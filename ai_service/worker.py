"""Bounded CLI worker for queued StyleGraph AI work.

Run as ``python -m ai_service.worker --once`` or under a process supervisor.
Only this process holds the Supabase service key and Groq API key.
"""

from __future__ import annotations

import argparse
import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import logging
import math
import os
import signal
import socket
import threading
import time
import uuid
from typing import Any, Callable
from urllib.parse import quote

import httpx
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from fastapi import HTTPException
from groq import Groq
from ai_service.config import Settings, get_settings
from ai_service.models import OutfitRequest, WardrobeItem
from ai_service.outfit_photo_observability import (
    OutfitPhotoObservation, elapsed_ms, log_event, log_timing_summary,
    observe_outfit_photo, queue_wait_ms,
)
from ai_service.outfit_photo_worker import InvalidProviderOutput, RemoteProviderUnavailable, extract_outfit_photo
from ai_service.providers.groq_provider import GroqProvider
from ai_service.services.outfit_service import OutfitService

from ai_service.providers.outfit import (
    OutfitPhotoProvider,
    build_outfit_provider,
)

logger = logging.getLogger(__name__)
DAILY_PROMPT_VERSION = "daily-outfit-v1"
DAILY_SCHEMA_VERSION = "outfit-response-v1"
EXTRACTION_PROMPT_VERSION = "single-garment-v1"
EXTRACTION_SCHEMA_VERSION = "garment-draft-v1"


class InvalidJobInput(Exception):
    """A permanent input/validation problem, never logged with user data."""


class ProviderUnavailable(Exception):
    """A transient provider failure."""


class WorkerConfigurationError(RuntimeError):
    """A sanitized startup failure containing variable names, never values."""


def validate_worker_settings(settings: Settings) -> None:
    missing: list[str] = []
    if not settings.supabase_url:
        missing.append("SUPABASE_URL")
    if not settings.supabase_server_key:
        missing.append("SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY")
    if not settings.groq_api_key:
        missing.append("GROQ_API_KEY")
    if settings.outfit_provider == "gemini" and not settings.gemini_api_key:
        missing.append("GEMINI_API_KEY")
    if settings.outfit_provider == "notebook":
        if not settings.outfit_pipeline_url:
            missing.append("OUTFIT_PIPELINE_URL")
        if not settings.outfit_pipeline_token:
            missing.append("OUTFIT_PIPELINE_TOKEN")
    if missing:
        raise WorkerConfigurationError("Missing required worker configuration: " + ", ".join(missing))


def build_worker_id() -> str:
    """Return an instance-unique, log-safe identity within the DB text limit."""
    hostname = "".join(char if char.isalnum() or char in "-." else "-" for char in socket.gethostname())
    return f"{hostname[:48]}-{os.getpid()}-{uuid.uuid4().hex[:10]}"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def log_worker_event(event: str, **fields: str | int | float | None) -> None:
    """Emit only explicitly supplied operational metadata."""
    logger.info("%s %s", event, json.dumps(fields, sort_keys=True), extra={"event": event, **fields})


def configure_worker_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    # httpx request lines include private REST filters and storage object paths.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


@dataclass
class WorkerHealth:
    worker_id: str
    started_at: str
    last_claim_at: str | None = None
    last_success_at: str | None = None


class ShutdownController:
    def __init__(self) -> None:
        self.requested = False
        self.event = threading.Event()

    def request(self, signum: int | None = None, _frame: object = None) -> None:
        if not self.requested:
            logger.info("WORKER_SHUTDOWN_REQUESTED signal=%s", signum)
        self.requested = True
        self.event.set()


def safe_usage(response: Any) -> dict[str, int]:
    usage = getattr(response, "usage", None)
    values = {}
    for field in ("prompt_tokens", "completion_tokens", "total_tokens"):
        count = getattr(usage, field, None)
        if isinstance(count, int) and not isinstance(count, bool) and count >= 0:
            values[field] = count
    return values


class SupabaseRest:
    def __init__(
        self,
        url: str,
        service_key: str,
    ) -> None:

        if not url or not service_key:
            raise RuntimeError(
                "Supabase worker configuration is missing"
            )

        self._base = url.rstrip("/")

        headers = {
            "apikey": service_key,
            "Content-Type": "application/json",
        }

        # Legacy Supabase service-role JWT.
        if service_key.startswith("eyJ"):
            headers["Authorization"] = (
                f"Bearer {service_key}"
            )

        self._client = httpx.Client(
            timeout=30,
            headers=headers,
        )

    def close(self) -> None:
        self._client.close()

    def rpc(self, name: str, payload: dict[str, Any]) -> Any:
        response = self._client.post(f"{self._base}/rest/v1/rpc/{name}", json=payload)
        response.raise_for_status()
        return response.json() if response.content else None

    def rows(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        response = self._client.get(f"{self._base}/rest/v1/{table}", params=params)
        response.raise_for_status()
        data = response.json()
        if not isinstance(data, list):
            raise InvalidJobInput("Unexpected database result")
        return data

    def private_image(self, bucket: str, path: str) -> tuple[bytes, str]:
        if bucket != "private-wardrobe-media" or not path or ".." in path:
            raise InvalidJobInput("Invalid private media reference")
        url = f"{self._base}/storage/v1/object/authenticated/{quote(bucket)}/{quote(path, safe='/')}"
        response = self._client.get(url)
        response.raise_for_status()
        data = response.content
        mime = response.headers.get("content-type", "").split(";", 1)[0]
        if mime not in ("image/jpeg", "image/png", "image/webp") or not 0 < len(data) <= 10_485_760:
            raise InvalidJobInput("Invalid private image")
        return data, mime

    def upload_private_png(self, user_id: str, path: str, data: bytes) -> None:
        if not path.startswith(f"{user_id}/") or not path.endswith(".png"):
            raise InvalidJobInput("Invalid generated image path")
        response = self._client.post(
            f"{self._base}/storage/v1/object/private-wardrobe-media/{quote(path, safe='/')}",
            content=data, headers={"Content-Type": "image/png", "x-upsert": "false"})
        response.raise_for_status()

    def delete_private_image(self, user_id: str, path: str) -> None:
        if not path.startswith(f"{user_id}/") or not path.endswith(".png"):
            raise InvalidJobInput("Invalid generated image path")
        response = self._client.request("DELETE",
            f"{self._base}/storage/v1/object/private-wardrobe-media",
            json={"prefixes": [path]})
        response.raise_for_status()


def classify_failure(exc: Exception) -> tuple[str, str, str]:
    if isinstance(exc, InvalidProviderOutput):
        return "permanent_error", "PROVIDER_INVALID", "invalid"
    if isinstance(exc, RemoteProviderUnavailable):
        return "retryable_error", "PROVIDER_UNAVAILABLE", "not_run"
    if isinstance(exc, (InvalidJobInput, HTTPException, ValueError)):
        return "permanent_error", "INVALID_INPUT", "invalid"
    if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
        return "retryable_error", "PROVIDER_TIMEOUT", "not_run"
    if isinstance(exc, httpx.HTTPError):
        return "retryable_error", "PERSISTENCE_FAILED", "not_run"
    return "retryable_error", "PROVIDER_UNAVAILABLE", "not_run"


def _daily_outfit(db: SupabaseRest, job: dict[str, Any], outfit_service: OutfitService) -> dict[str, Any]:
    user_id = job["user_id"]
    dna_rows = db.rows("fashion_dna", {"user_id": f"eq.{user_id}", "select": "vector", "limit": "1"})
    membership = db.rows("user_wardrobe_items", {
        "user_id": f"eq.{user_id}", "retired_at": "is.null",
        "select": "wardrobe_items(id,display_name,layer_role,style_tags,status)",
    })
    if not dna_rows:
        raise InvalidJobInput("Fashion DNA missing")
    items = []
    for row in membership:
        item = row.get("wardrobe_items")
        if isinstance(item, dict) and item.get("status") == "confirmed" and item.get("layer_role") in (
            "base_layer", "bottom", "one_piece", "footwear", "outerwear", "accessory"
        ):
            items.append(WardrobeItem(
                id=item["id"], display_name=item.get("display_name") or "Garment",
                image_url=None, layer_role=item["layer_role"], style_tags=item.get("style_tags") or {},
            ))
    if not items:
        raise InvalidJobInput("No eligible wardrobe items")
    request = OutfitRequest(user_id=user_id, fashion_dna=dna_rows[0]["vector"], wardrobe_items=items)
    return outfit_service.generate(request).model_dump()


def _extract_garment(db: SupabaseRest, job: dict[str, Any], vision_client: Groq, vision_model: str) -> tuple[dict[str, Any], dict[str, int]]:
    if not vision_model:
        raise InvalidJobInput("Vision model is not configured")
    item_id = job.get("wardrobe_item_id")
    items = db.rows("wardrobe_items", {"id": f"eq.{item_id}", "select": "id,media_asset_id,status", "limit": "1"})
    if not items or items[0].get("status") != "draft" or not items[0].get("media_asset_id"):
        raise InvalidJobInput("Draft item is unavailable")
    asset_id = items[0]["media_asset_id"]
    assets = db.rows("media_assets", {"id": f"eq.{asset_id}", "owner_id": f"eq.{job['user_id']}",
        "select": "bucket_id,object_path,status", "limit": "1"})
    if not assets or assets[0]["status"] != "active":
        raise InvalidJobInput("Private media is unavailable")
    if not assets[0]["object_path"].startswith(f"{job['user_id']}/"):
        raise InvalidJobInput("Private media owner path mismatch")
    image, mime = db.private_image(assets[0]["bucket_id"], assets[0]["object_path"])
    data_url = f"data:{mime};base64,{base64.b64encode(image).decode('ascii')}"
    try:
        response = vision_client.chat.completions.create(
            model=vision_model, response_format={"type": "json_object"}, temperature=0.1,
            messages=[{"role": "system", "content": (
                "Describe only the main visible garment. Return JSON with category "
                "(top,bottom,one_piece,footwear,outerwear,accessory), display_name, color_primary, "
                "and confidence from 0 to 1. Do not invent brand, material, or hidden details."
            )}, {"role": "user", "content": [{"type": "text", "text": "Classify this garment."},
                {"type": "image_url", "image_url": {"url": data_url}}]}],
        )
    except Exception as exc:
        raise ProviderUnavailable from exc
    try:
        content = response.choices[0].message.content
        result = json.loads(content)
    except (AttributeError, IndexError, TypeError, json.JSONDecodeError) as exc:
        raise InvalidJobInput("Vision result was not valid JSON") from exc
    if not isinstance(result, dict) or result.get("category") not in (
        "top", "bottom", "one_piece", "footwear", "outerwear", "accessory"
    ) or not isinstance(result.get("display_name"), str) or not 0 < len(result["display_name"].strip()) <= 120 \
      or not isinstance(result.get("color_primary"), str) or not 0 < len(result["color_primary"].strip()) <= 80 \
      or not isinstance(result.get("confidence"), (float, int)) or isinstance(result.get("confidence"), bool) \
      or not math.isfinite(result["confidence"]) or not 0 <= result["confidence"] <= 1:
        raise InvalidJobInput("Vision result failed validation")
    return ({key: result[key] for key in ("category", "display_name", "color_primary", "confidence")},
            safe_usage(response))


def process_one(
    db: SupabaseRest,
    worker_id: str,
    outfit_service: OutfitService,
    vision_client: Groq,
    vision_model: str,
    settings: Settings,
    outfit_provider: OutfitPhotoProvider,
    on_claim: Callable[[], None] | None = None,
    on_success: Callable[[], None] | None = None,
) -> bool:
    jobs = db.rpc("claim_ai_jobs", {"p_worker_id": worker_id, "p_limit": 1, "p_lease_seconds": 900})
    if not jobs:
        return False
    if on_claim:
        on_claim()
    job = jobs[0]
    started = time.perf_counter()
    if job["job_type"] == "daily_outfit":
        prompt_version, schema_version = DAILY_PROMPT_VERSION, DAILY_SCHEMA_VERSION
        model = outfit_service._groq.model
    elif job["job_type"] == "outfit_photo":
        prompt_version = outfit_provider.prompt_version
        schema_version = outfit_provider.schema_version
        model = outfit_provider.model
    else:
        prompt_version, schema_version = EXTRACTION_PROMPT_VERSION, EXTRACTION_SCHEMA_VERSION
        model = vision_model or "unconfigured"
    result: dict[str, Any] | None = None
    garments: list[dict[str, Any]] | None = None
    usage: dict[str, int] = {}
    outcome, error_code, validation = "succeeded", None, "valid"
    observation = None
    completion_succeeded = False
    if job["job_type"] == "outfit_photo":
        observation = OutfitPhotoObservation(
            job["id"], queue_wait_ms=queue_wait_ms(job.get("created_at")),
            provider=outfit_provider.name, model=model,
        )
        log_event(logger, "job_claimed", observation, job_type=job["job_type"],
                  attempt=job["total_attempts"], provider=outfit_provider.name, model=model)
    try:
        if job["job_type"] == "daily_outfit":
            result = _daily_outfit(db, job, outfit_service)
            usage = getattr(outfit_service._groq, "last_usage", {})
        elif job["job_type"] == "wardrobe_extraction":
            result, usage = _extract_garment(db, job, vision_client, vision_model)
        elif job["job_type"] == "outfit_photo":
            provider_started = time.perf_counter()
            with observe_outfit_photo(observation):
                garments = outfit_provider.extract(
                    db,
                    job,
                )
            if observation.provider_latency_ms == 0:
                observation.provider_latency_ms = elapsed_ms(provider_started)
        else:
            raise InvalidJobInput("Unknown job type")
    except Exception as exc:
        outcome, error_code, validation = classify_failure(exc)
        if observation:
            log_event(logger, "job_failed", observation, level=logging.WARNING,
                      safe_error_code=error_code, stage=observation.stage,
                      total_latency_ms=elapsed_ms(started))
        else:
            logger.warning("job_id=%s outcome=%s code=%s", job["id"], outcome, error_code)
    metadata = {
        "p_job_id": job["id"], "p_worker_id": worker_id, "p_attempt": job["total_attempts"],
        "p_outcome": outcome,
        "p_provider": (
    outfit_provider.name
    if job["job_type"] == "outfit_photo"
    else "groq"
),
        "p_model": model,
        "p_prompt_version": prompt_version, "p_schema_version": schema_version,
        "p_validation_status": validation, "p_latency_ms": round((time.perf_counter() - started) * 1000),
        "p_usage": usage, "p_safe_error_code": error_code, "p_result": result,
    }
    try:
        if observation:
            observation.stage = "completion_rpc"
            completion_started = time.perf_counter()
            log_event(logger, "completion_rpc_started", observation,
                      rpc="complete_outfit_photo_job" if outcome == "succeeded" else "complete_ai_job")
        if job["job_type"] == "outfit_photo" and outcome == "succeeded":
            db.rpc("complete_outfit_photo_job", {
                "p_job_id": job["id"], "p_worker_id": worker_id,
                "p_attempt": job["total_attempts"], "p_provider": outfit_provider.name,
                "p_model": model, "p_prompt_version": prompt_version,
                "p_schema_version": schema_version, "p_latency_ms": metadata["p_latency_ms"],
                "p_usage": usage, "p_garments": garments,
            })
        else:
            db.rpc("complete_ai_job", metadata)
        if observation:
            completion_ms = elapsed_ms(completion_started)
            observation.completion_rpc_ms = completion_ms
            completion_succeeded = True
            log_event(logger, "completion_rpc_completed", observation, duration_ms=completion_ms)
            if outcome == "succeeded":
                log_event(logger, "job_completed", observation, status=outcome,
                          total_latency_ms=elapsed_ms(started),
                          provider_latency_ms=observation.provider_latency_ms,
                          persistence_latency_ms=round(observation.storage_upload_seconds * 1000) + completion_ms,
                          garment_count=len(garments or []))
        if outcome == "succeeded" and on_success:
            on_success()
    except httpx.HTTPError:
        # The lease will expire and the database will retry or dead-letter it.
        if observation:
            error_code = "PERSISTENCE_FAILED"
            log_event(logger, "job_failed", observation, level=logging.ERROR,
                      safe_error_code="PERSISTENCE_FAILED", stage=observation.stage,
                      total_latency_ms=elapsed_ms(started))
        else:
            logger.error("job_id=%s completion_failed", job["id"])
    except Exception:
        if observation:
            error_code = "PERSISTENCE_FAILED"
            log_event(logger, "job_failed", observation, level=logging.ERROR,
                      safe_error_code="PERSISTENCE_FAILED", stage=observation.stage,
                      total_latency_ms=elapsed_ms(started))
        raise
    finally:
        if observation:
            observation.worker_total_ms = elapsed_ms(started)
            observation.garment_count = len(garments or [])
            observation.outcome = "succeeded" if outcome == "succeeded" and completion_succeeded else "failed"
            observation.error_classification = error_code
            log_timing_summary(logger, observation)
    return True


def run_worker_loop(
    process_next: Callable[[], bool],
    shutdown: ShutdownController,
    health: WorkerHealth,
    *,
    poll_seconds: float,
    heartbeat_seconds: float,
    once: bool = False,
) -> None:
    next_heartbeat = time.monotonic() + heartbeat_seconds
    while not shutdown.requested:
        processed = process_next()
        if once or shutdown.requested:
            break
        now = time.monotonic()
        if now >= next_heartbeat:
            log_worker_event(
                "WORKER_HEARTBEAT",
                worker_id=health.worker_id,
                started_at=health.started_at,
                last_claim_at=health.last_claim_at,
                last_success_at=health.last_success_at,
            )
            next_heartbeat = now + heartbeat_seconds
        if not processed:
            shutdown.event.wait(poll_seconds)


def start_health_server(port: int, ready: threading.Event, shutdown: ShutdownController) -> ThreadingHTTPServer:
    """Expose only operational readiness; never expose job or credential data."""
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path not in ("/", "/health", "/healthz"):
                self.send_error(404)
                return
            healthy = ready.is_set() and not shutdown.requested
            body = b'{"status":"ok"}' if healthy else b'{"status":"not_ready"}'
            self.send_response(200 if healthy else 503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:
            pass

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description="Run bounded StyleGraph AI jobs")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--poll-seconds", type=float, default=2.0)
    parser.add_argument("--heartbeat-seconds", type=float, default=60.0)
    args = parser.parse_args()
    if not 1 <= args.poll_seconds <= 60:
        parser.error("--poll-seconds must be between 1 and 60")
    if not 30 <= args.heartbeat_seconds <= 300:
        parser.error("--heartbeat-seconds must be between 30 and 300")
    configure_worker_logging()

    settings = get_settings()
    try:
        validate_worker_settings(settings)
    except WorkerConfigurationError as exc:
        logger.error("WORKER_STARTUP_FAILED %s", exc)
        raise SystemExit(2) from None
    outfit_provider = build_outfit_provider(settings)

    vision_model = settings.groq_vision_model

    db = SupabaseRest(settings.supabase_url, settings.supabase_server_key)
    provider = GroqProvider(settings.groq_api_key, settings.groq_model, settings.temperature,
                            settings.max_retries, settings.backoff_seconds)
    service = OutfitService(provider)
    worker_id = build_worker_id()
    health = WorkerHealth(worker_id=worker_id, started_at=utc_now())
    shutdown = ShutdownController()
    signal.signal(signal.SIGTERM, shutdown.request)
    signal.signal(signal.SIGINT, shutdown.request)
    vision_client = Groq(api_key=settings.groq_api_key)
    log_worker_event(
        "WORKER_STARTED",
        worker_id=worker_id,
        provider=outfit_provider.name,
        poll_seconds=args.poll_seconds,
        heartbeat_seconds=args.heartbeat_seconds,
    )

    def mark_claim() -> None:
        health.last_claim_at = utc_now()

    def mark_success() -> None:
        health.last_success_at = utc_now()

    ready = threading.Event()
    health_server = None

    def process_next() -> bool:
        processed = process_one(
            db, worker_id, service, vision_client, vision_model, settings, outfit_provider,
            on_claim=mark_claim, on_success=mark_success,
        )
        ready.set()
        return processed

    try:
        if not args.once and os.environ.get('PORT'):
            health_server = start_health_server(int(os.environ['PORT']), ready, shutdown)
        run_worker_loop(
            process_next, shutdown, health,
            poll_seconds=args.poll_seconds,
            heartbeat_seconds=args.heartbeat_seconds,
            once=args.once,
        )
    finally:
        ready.clear()
        if health_server is not None:
            health_server.shutdown()
            health_server.server_close()
        db.close()
        log_worker_event("WORKER_STOPPED", worker_id=worker_id)


if __name__ == "__main__":
    main()
