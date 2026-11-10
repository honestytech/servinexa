"""XML-RPC transport adapter."""

import hmac
import logging
import sqlite3
import xml.parsers.expat
import xmlrpc.client

from fastapi import APIRouter, Request
from fastapi.responses import Response
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from ussd_app.application.ussd import ProtocolError

router = APIRouter()
logger = logging.getLogger(__name__)


def fault(code, message, status=200):
    return xml_response(xmlrpc.client.Fault(code, message), status)


def xml_response(result, status=200):
    params = result if isinstance(result, xmlrpc.client.Fault) else (result,)
    body = xmlrpc.client.dumps(params, methodresponse=True, encoding="UTF-8")
    return Response(body, status_code=status, media_type="application/xml")


@router.post("/api/v1/ussd/endpoint")
async def ussd(request: Request):
    def failed(code, message, status=200):
        request.app.state.stats.record(False)
        return fault(code, message, status)

    token = request.app.state.ussd_token
    if token:
        actual = request.headers.get("authorization", "")
        if not hmac.compare_digest(
            actual.encode("utf-8"), ("Bearer " + token).encode("utf-8")
        ):
            return failed(401, "Authentication required", 401)
    media_type = (
        request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    )
    if media_type not in ("application/xml", "text/xml"):
        return failed(415, "Content-Type must be application/xml or text/xml", 415)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 16384:
            return failed(413, "XML request exceeds 16 KB", 413)
        body.extend(chunk)
    try:
        text = bytes(body).decode("utf-8")
        if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
            return failed(400, "DTD and entity declarations are not allowed", 400)
        params, method = xmlrpc.client.loads(text)
    except (
        xml.parsers.expat.ExpatError,
        UnicodeError,
        ValueError,
        TypeError,
        xmlrpc.client.Fault,
    ):
        return failed(400, "Malformed UTF-8 XML-RPC request", 400)
    if method != "USSD_MESSAGE" or len(params) != 1:
        return failed(400, "Expected USSD_MESSAGE with one struct parameter")
    try:
        result = await run_in_threadpool(request.app.state.sessions.process, params[0])
    except ProtocolError as exc:
        return failed(exc.code, str(exc))
    except (sqlite3.OperationalError, SQLAlchemyError):
        logger.error("USSD storage unavailable")
        return failed(503, "Session storage unavailable; retry the same sequence", 503)
    except Exception:  # noqa: BLE001 - Contain unexpected failures without exposing request data.
        logger.error("USSD processing failed")
        return failed(500, "Unable to process USSD request", 500)
    request.app.state.stats.record(True)
    return xml_response(result)
