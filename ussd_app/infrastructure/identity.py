"""Configured OIDC identity; authorization remains in the application's database."""

import hmac
import os
import time
from urllib.parse import urlparse

import httpx
import jwt


class IdentityUnavailable(ValueError):
    pass


class IdentityProvider:
    def __init__(self):
        self.issuer = os.environ.get("OIDC_ISSUER_URL", "").rstrip("/")
        self.client_id = os.environ.get("OIDC_CLIENT_ID", "")
        self.redirect_uri = os.environ.get("OIDC_REDIRECT_URI", "")
        self.client_secret = os.environ.get("OIDC_CLIENT_SECRET", "")
        self.operators = set(
            filter(None, os.environ.get("OIDC_OPERATOR_SUBJECTS", "").split(","))
        )
        self.operator_email_domains = {
            domain.strip().lower()
            for domain in os.environ.get("OIDC_OPERATOR_EMAIL_DOMAINS", "").split(",")
            if domain.strip()
        }
        self._discovery = None
        self._discovered_at = 0
        self._keys = None

    @property
    def configured(self):
        return bool(self.issuer and self.client_id and self.redirect_uri)

    def discovery(self):
        if not self.configured:
            raise IdentityUnavailable("SSO is not configured")
        if self._discovery and time.time() - self._discovered_at < 3600:
            return self._discovery
        try:
            if urlparse(self.issuer).scheme != "https":
                raise ValueError("HTTPS issuer required")
            response = httpx.get(
                self.issuer + "/.well-known/openid-configuration", timeout=5
            )
            response.raise_for_status()
            data = response.json()
            if data["issuer"].rstrip("/") != self.issuer:
                raise ValueError("Issuer mismatch")
            for key in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
                if urlparse(data[key]).scheme != "https":
                    raise ValueError("HTTPS endpoint required")
            self._keys = jwt.PyJWKClient(data["jwks_uri"], timeout=5)
            self._discovery, self._discovered_at = data, time.time()
            return data
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise IdentityUnavailable("Identity provider unavailable") from None

    def verify(self, token):
        self.discovery()
        try:
            key = self._keys.get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                key.key,
                algorithms=["RS256", "ES256"],
                audience=self.client_id,
                issuer=self.issuer,
                leeway=30,
                options={"require": ["exp", "iat", "sub", "iss", "aud"]},
            )
            if not isinstance(claims["sub"], str) or not claims["sub"]:
                raise ValueError("Invalid subject")
            return claims
        except (jwt.PyJWTError, ValueError, TypeError):
            raise IdentityUnavailable("SSO credential rejected or expired") from None

    def exchange(self, code, verifier, nonce):
        data = self.discovery()
        payload = {
            "grant_type": "authorization_code",
            "client_id": self.client_id,
            "redirect_uri": self.redirect_uri,
            "code": code,
            "code_verifier": verifier,
        }
        if self.client_secret:
            payload["client_secret"] = self.client_secret
        try:
            result = httpx.post(data["token_endpoint"], data=payload, timeout=10)
            result.raise_for_status()
            token = result.json()["id_token"]
            claims = self.verify(token)
            if not hmac.compare_digest(str(claims.get("nonce", "")), nonce):
                raise ValueError("Nonce mismatch")
            return token
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise IdentityUnavailable("SSO sign-in failed") from None
