"""Run from a scheduled trusted worker to enforce document retention."""

import os
import time
from pathlib import Path

from ussd_app.domain.menu import MenuConfig
from ussd_app.infrastructure.documents import DocumentStorage
from ussd_app.infrastructure.store import RelationalStore
from ussd_app.settings import ROOT, database_url


def main():
    documents = DocumentStorage(
        os.environ.get("DOCUMENT_STORAGE_DIR") or ROOT / "data" / "customer-documents",
        os.environ.get("DOCUMENT_GCS_BUCKET"),
    )
    store = RelationalStore(
        database_url(),
        MenuConfig.model_validate_json(
            (Path(ROOT) / "menus" / "default.json").read_text()
        ),
    )
    try:
        removed = 0
        for document in store.expired_documents(time.time()):
            documents.delete(document["object_key"])
            store.purge_document(document["customer_id"], document["id"])
            removed += 1
        print(f"Deleted {removed} expired document objects.")
    finally:
        store.close()


if __name__ == "__main__":
    main()
