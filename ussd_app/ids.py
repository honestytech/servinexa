"""Generate resource IDs without creating or changing any resources."""

import argparse
import uuid

KINDS = ("customer", "app", "node", "variable", "connector", "action")


def generate_id(kind: str) -> str:
    if kind not in KINDS:
        raise ValueError("Unknown resource kind")
    value = uuid.uuid4().hex
    return value if kind == "app" else f"{kind}_{value}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=KINDS)
    print(generate_id(parser.parse_args().kind))
