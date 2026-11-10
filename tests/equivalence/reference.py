"""Read-only, stdin/stdout oracle over the unchanged Python pure contracts/runtime."""

import json
import sys
from pathlib import Path

from pydantic import TypeAdapter

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from ussd_app.domain.capabilities import (  # noqa: E402
    CapabilityVersion,
    ScalarSchema,
)
from ussd_app.domain.experience import ExperienceDefinition  # noqa: E402
from ussd_app.domain.invocations import (  # noqa: E402
    InvocationRequest,
    InvocationResult,
    digest,
    sign_result,
)
from ussd_app.domain.runtime import (  # noqa: E402
    ExecutionState,
    InteractionResult,
    TransitionEngine,
    TransitionOutcome,
)

KEY = bytes.fromhex("11" * 32)


def encoded(value):
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json", by_alias=True)
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )


def run(case):
    kind = case["kind"]
    if kind == "contract":
        if case["model"] == "interaction":
            return {
                "ok": True,
                "canonical": encoded(
                    TypeAdapter(InteractionResult).validate_json(case["json"])
                ),
            }
        model = {
            "experience": ExperienceDefinition,
            "capability": CapabilityVersion,
            "state": ExecutionState,
            "request": InvocationRequest,
            "result": InvocationResult,
            "scalar": ScalarSchema,
            "outcome": TransitionOutcome,
        }[case["model"]].model_validate_json(case["json"])
        if "value_json" in case:
            model.validate_value(json.loads(case["value_json"]))
        return {"ok": True, "canonical": encoded(model)}
    if kind == "numbers":

        def invalid(_):
            raise ValueError("Nonfinite number")

        data = json.loads(case["json"], parse_constant=invalid)
        return {"ok": True, "canonical": encoded(data)}
    if kind == "trace":
        definition = ExperienceDefinition.model_validate_json(case["definition"])
        capabilities = tuple(
            CapabilityVersion.model_validate_json(value)
            for value in case.get("capabilities", [])
        )
        engine = TransitionEngine(definition, capabilities=capabilities, result_key=KEY)
        outcome = engine.initialize(
            **({"execution_id": case["execution_id"]} if "execution_id" in case else {})
        )
        trace = [encoded(outcome)]
        state = outcome.state
        previous_result = None
        for step in case.get("steps", []):
            if step["kind"] == "advance":
                outcome = engine.advance(state, json.loads(step["json"]))
            elif step["kind"] == "resume":
                source = json.loads(step.get("json", state.canonical_json()))
                if "patch" in step:
                    source = state.model_dump(mode="python")
                    source.update(json.loads(step["patch"]))
                outcome = engine.resume(source)
            else:
                if step.get("duplicate"):
                    result = previous_result
                    if "patch" in step:
                        data = result.model_dump(mode="python")
                        data.pop("signature")
                        data.update(json.loads(step["patch"]))
                        result = sign_result(data, KEY)
                else:
                    request = state.pending.request
                    data = {
                        "invocation_id": request.invocation_id,
                        "input_digest": request.input_digest,
                        "capability_digest": request.capability_digest,
                        "status": step.get("status", "succeeded"),
                        "outputs": json.loads(step.get("outputs", "{}")),
                    }
                    data.update(json.loads(step.get("patch", "{}")))
                    result = sign_result(data, KEY)
                    if step.get("bad_signature"):
                        result.signature = "0" * 64
                    previous_result = result
                outcome = engine.accept_result(state, result)
            trace.append(encoded(outcome))
            if outcome.state is not None:
                state = outcome.state
        return {
            "ok": True,
            "trace": trace,
            "definition": definition.canonical_json(),
            "fingerprint": digest(definition.model_dump(mode="json")),
        }
    raise ValueError("Unsupported reference operation")


def main():
    results = []
    for case in json.loads(sys.stdin.read()):
        try:
            results.append(run(case))
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
            results.append({"ok": False})
    print(json.dumps(results, ensure_ascii=False))


if __name__ == "__main__":
    main()
