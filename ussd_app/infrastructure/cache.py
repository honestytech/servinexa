"""Optional Redis cache; the database remains authoritative."""

import logging

import redis

logger = logging.getLogger(__name__)


class MenuCache:
    def __init__(self, url, namespace="ussd"):
        self.client = redis.Redis.from_url(
            url,
            decode_responses=True,
            socket_timeout=1,
            socket_connect_timeout=1,
        )
        self.namespace = namespace

    def get(self, key):
        try:
            return self.client.get(self.namespace + ":" + key)
        except redis.RedisError:
            logger.warning("Menu cache unavailable; using database")
            return None

    def set(self, key, value):
        try:
            self.client.set(self.namespace + ":" + key, value, ex=3600)
        except redis.RedisError:
            logger.warning("Menu cache unavailable; using database")

    def ready(self):
        self.client.ping()

    def close(self):
        self.client.close()
