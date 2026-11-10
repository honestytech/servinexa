FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.lock ./
RUN pip install --no-cache-dir -r requirements.lock \
    && useradd --create-home --uid 10001 ussd \
    && mkdir -p /app/data/customer-documents && chown -R ussd:ussd /app/data
COPY --chown=ussd:ussd ussd_app ./ussd_app
COPY --chown=ussd:ussd menus ./menus
COPY --chown=ussd:ussd alembic.ini ./
COPY --chown=ussd:ussd migrations ./migrations
USER ussd
EXPOSE 8080
CMD ["python", "-m", "uvicorn", "ussd_app.main:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log", "--timeout-keep-alive", "5"]
