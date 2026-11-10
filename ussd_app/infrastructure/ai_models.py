"""HTTP adapters for explicitly selected AI model providers."""

import json

import httpx

from ussd_app.application.models import AIUnavailable, AssistantModel


def record_usage(data, callback):
    if callback is None:
        return
    input_tokens, output_tokens = (
        data.get("input_tokens"),
        data.get("output_tokens"),
    )
    cached = (data.get("input_tokens_details") or {}).get("cached_tokens", 0)
    if (
        type(input_tokens) is int
        and type(output_tokens) is int
        and type(cached) is int
        and 0 <= cached <= input_tokens
        and output_tokens >= 0
    ):
        callback(
            {
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "cached_tokens": cached,
            }
        )


class OllamaModel:
    provider = "ollama"

    def __init__(self, url=None, model=None, transport=None):
        self.url = url.rstrip("/") if url else None
        self.model = model or "qwen2.5:0.5b"
        self.transport = transport

    @property
    def configured(self):
        return bool(self.url)

    async def chat(self, system, instruction, schema=None, on_usage=None):
        if not self.configured:
            raise AIUnavailable(
                "AI is not configured. Configure the selected provider on the server."
            )
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": instruction},
            ],
            "stream": False,
            "options": {"temperature": 0, "num_predict": 12000 if schema else 4000},
        }
        if schema:
            payload["format"] = schema
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(60, connect=3),
                transport=self.transport,
            ) as client:
                result = await client.post(self.url + "/api/chat", json=payload)
                result.raise_for_status()
                data = result.json()
                record_usage(
                    {
                        "input_tokens": data.get("prompt_eval_count"),
                        "output_tokens": data.get("eval_count"),
                    },
                    on_usage,
                )
                return data["message"]["content"]
        except (httpx.ConnectTimeout, httpx.ConnectError):
            raise AIUnavailable("Private AI connection unavailable.") from None
        except httpx.TimeoutException:
            raise AIUnavailable(
                "Private AI timed out; usage needs reconciliation.", uncertain=True
            ) from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise AIUnavailable(
                "Private AI service unavailable or model not loaded.",
                uncertain=not isinstance(exc, httpx.HTTPStatusError)
                or exc.response.status_code >= 500,
            ) from None


class OpenAIModel:
    provider = "openai"

    def __init__(self, api_key=None, model=None, transport=None):
        self.api_key = api_key
        self.model = model or "gpt-4.1-mini"
        self.transport = transport

    @property
    def configured(self):
        return bool(self.api_key)

    async def chat(self, system, instruction, schema=None, on_usage=None):
        if not self.configured:
            raise AIUnavailable(
                "AI is not configured. Configure the selected provider on the server."
            )
        payload = {
            "model": self.model,
            "store": False,
            "instructions": system,
            "input": instruction,
            "max_output_tokens": 12000 if schema else 4000,
        }
        if schema:
            payload["instructions"] += (
                " Return only a JSON object matching this schema: " + json.dumps(schema)
            )
            payload["text"] = {"format": {"type": "json_object"}}
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(60, connect=3), transport=self.transport
            ) as client:
                result = await client.post(
                    "https://api.openai.com/v1/responses",
                    headers={"Authorization": "Bearer " + self.api_key},
                    json=payload,
                )
                result.raise_for_status()
                data = result.json()
                record_usage(data.get("usage") or {}, on_usage)
                if data.get("status") != "completed":
                    raise ValueError("Incomplete response")
                parts = [
                    item
                    for output in data["output"]
                    if output.get("type") == "message"
                    for item in output["content"]
                ]
                if any(item.get("type") == "refusal" for item in parts):
                    raise ValueError("Model refusal")
                answer = "".join(
                    item["text"] for item in parts if item.get("type") == "output_text"
                )
                if not answer:
                    raise ValueError("Empty response")
                return answer
        except (httpx.ConnectTimeout, httpx.ConnectError):
            raise AIUnavailable("OpenAI connection unavailable.") from None
        except httpx.TimeoutException:
            raise AIUnavailable(
                "OpenAI timed out; reserved credits need usage reconciliation.",
                uncertain=True,
            ) from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise AIUnavailable(
                "OpenAI unavailable or returned an incomplete response. "
                "Nothing was published.",
                uncertain=not isinstance(exc, httpx.HTTPStatusError)
                or exc.response.status_code >= 500,
            ) from None


def create_model_client(
    url=None, model=None, transport=None, *, provider="ollama", api_key=None
) -> AssistantModel:
    if provider == "ollama":
        return OllamaModel(url, model, transport)
    if provider == "openai":
        return OpenAIModel(api_key, model, transport)
    raise ValueError("AI_PROVIDER must be ollama or openai")
