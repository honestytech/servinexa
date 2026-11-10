"""Private verification objects; document access always passes API authorization."""

import os
from pathlib import Path


class DocumentStorage:
    def __init__(self, directory, bucket=None):
        self.root = Path(directory).resolve()
        self.bucket = None
        if bucket:
            from google.cloud import storage

            self.bucket = storage.Client().bucket(bucket)
            self.bucket.reload()
            if (
                self.bucket.iam_configuration.public_access_prevention != "enforced"
                or not self.bucket.iam_configuration.uniform_bucket_level_access_enabled
            ):
                raise ValueError(
                    "KYC bucket requires enforced public access prevention and uniform access"
                )
        else:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)

    def _path(self, key):
        path = (self.root / key).resolve()
        if self.root not in path.parents:
            raise ValueError("Invalid document object")
        return path

    def put(self, key, data):
        if self.bucket:
            self._cloud(
                self.bucket.blob(key).upload_from_string,
                data,
                content_type="application/octet-stream",
                if_generation_match=0,
            )
            return
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        descriptor = os.open(
            path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600
        )
        with os.fdopen(descriptor, "wb") as target:
            target.write(data)

    def get(self, key):
        if self.bucket:
            return self._cloud(self.bucket.blob(key).download_as_bytes)
        return self._path(key).read_bytes()

    def delete(self, key):
        if self.bucket:
            self._cloud(self.bucket.blob(key).delete)
        else:
            self._path(key).unlink(missing_ok=True)

    @staticmethod
    def _cloud(function, *args, **kwargs):
        from google.api_core.exceptions import GoogleAPICallError

        try:
            return function(*args, **kwargs)
        except GoogleAPICallError:
            raise OSError("Private document storage unavailable") from None


def content_type(data):
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    raise ValueError("Only PDF, PNG and JPEG documents are accepted")
