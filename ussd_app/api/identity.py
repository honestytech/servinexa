from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ussd_app.api.admin import AuthorizedRole, body_as, storage_call
from ussd_app.infrastructure.identity import IdentityUnavailable

router = APIRouter(prefix="/admin/api")
operator_router = APIRouter(prefix="/admin/api")


class Exchange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=1, max_length=4096)
    verifier: str = Field(pattern=r"^[A-Za-z0-9._~-]{43,128}$")
    nonce: str = Field(min_length=32, max_length=128)


@router.get("/auth/config")
async def configuration(request: Request):
    provider = request.app.state.identity_provider
    result = {
        "configured": provider.configured,
        "development": request.app.state.development,
    }
    if provider.configured:
        try:
            discovery = await storage_call(provider.discovery)
        except IdentityUnavailable:
            raise HTTPException(503, "Identity provider unavailable") from None
        result.update(
            authorization_endpoint=discovery["authorization_endpoint"],
            client_id=provider.client_id,
            redirect_uri=provider.redirect_uri,
        )
    return result


@router.post("/auth/exchange")
async def exchange(request: Request):
    values = await body_as(request, Exchange)
    try:
        token = await storage_call(
            request.app.state.identity_provider.exchange,
            values.code,
            values.verifier,
            values.nonce,
        )
    except IdentityUnavailable:
        raise HTTPException(401, "SSO sign-in failed") from None
    return {"token": token}


@operator_router.get("/operator/me")
def operator_me(request: Request, role: AuthorizedRole):
    if role != "operator":
        raise HTTPException(403, "Platform operator permission required")
    return {"role": role, "actor": request.state.actor}
