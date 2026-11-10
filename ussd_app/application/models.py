"""Provider-independent contract for menu assistance."""

from collections.abc import Callable
from typing import Protocol

UsageCallback = Callable[[dict[str, int]], None]


class AIUnavailable(Exception):
    def __init__(self, message, *, uncertain=False):
        super().__init__(message)
        self.uncertain = uncertain


class AssistantModel(Protocol):
    provider: str
    model: str

    @property
    def configured(self) -> bool: ...

    async def chat(
        self,
        system: str,
        instruction: str,
        schema: dict | None = None,
        on_usage: UsageCallback | None = None,
    ) -> str: ...
