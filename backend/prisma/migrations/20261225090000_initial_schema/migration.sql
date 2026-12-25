-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('OWNER', 'OPERATOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "api_key_scope" AS ENUM ('READ', 'READ_WRITE');

-- CreateEnum
CREATE TYPE "carrier_availability" AS ENUM ('AVAILABLE', 'STUB');

-- CreateEnum
CREATE TYPE "carrier_account_status" AS ENUM ('ACTIVE', 'AUTH_FAILED', 'DISABLED');

-- CreateEnum
CREATE TYPE "circuit_state" AS ENUM ('CLOSED', 'OPEN', 'HALF_OPEN');

-- CreateEnum
CREATE TYPE "canonical_status" AS ENUM ('INFO_RECEIVED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_ATTEMPT', 'EXCEPTION', 'RTO_INITIATED', 'RTO_DELIVERED', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "payload_source" AS ENUM ('POLL', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "payload_state" AS ENUM ('PENDING', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "mapping_source" AS ENUM ('RULE', 'AI', 'HUMAN');

-- CreateEnum
CREATE TYPE "ai_state" AS ENUM ('NOT_NEEDED', 'PENDING', 'RESOLVED', 'LOW_CONFIDENCE');

-- CreateEnum
CREATE TYPE "insight_type" AS ENUM ('STUCK', 'FAILED_DELIVERY');

-- CreateEnum
CREATE TYPE "insight_state" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "explanation_source" AS ENUM ('TEMPLATE', 'RULE', 'AI');

-- CreateEnum
CREATE TYPE "failure_category" AS ENUM ('CUSTOMER_UNAVAILABLE', 'ADDRESS_ISSUE', 'REFUSED', 'PAYMENT_NOT_READY', 'RESCHEDULE_REQUESTED', 'OTHER');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('PENDING', 'IN_PROGRESS', 'RETRYING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "endpoint_disabled_reason" AS ENUM ('OWNER', 'GONE');

-- CreateEnum
CREATE TYPE "simulator_scenario" AS ENUM ('NORMAL_DELIVERY', 'DELAYED_IN_TRANSIT', 'TWO_FAILED_ATTEMPTS_THEN_RTO', 'STUCK_NO_UPDATES', 'DUPLICATE_AND_OUT_OF_ORDER');

-- CreateEnum
CREATE TYPE "simulator_channel" AS ENUM ('POLL', 'WEBHOOK', 'BOTH');

-- CreateEnum
CREATE TYPE "test_receiver_mode" AS ENUM ('OK', 'FAIL', 'TIMEOUT', 'FLAKY');

-- CreateTable
CREATE TABLE "tenant" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "demo_reset_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_user" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" "user_role" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_token" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_token_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_key" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "prefix" CHAR(11) NOT NULL,
    "key_hash" CHAR(64) NOT NULL,
    "scope" "api_key_scope" NOT NULL,
    "created_by" UUID,
    "last_used_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_key_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier" (
    "code" VARCHAR(32) NOT NULL,
    "hook_slug" VARCHAR(32) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "availability" "carrier_availability" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carrier_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "carrier_runtime" (
    "carrier_code" VARCHAR(32) NOT NULL,
    "circuit" "circuit_state" NOT NULL DEFAULT 'CLOSED',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "open_count" INTEGER NOT NULL DEFAULT 0,
    "open_until" TIMESTAMPTZ(3),
    "probe_until" TIMESTAMPTZ(3),
    "last_error" VARCHAR(200),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carrier_runtime_pkey" PRIMARY KEY ("carrier_code")
);

-- CreateTable
CREATE TABLE "carrier_account" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "carrier_code" VARCHAR(32) NOT NULL,
    "credentials_enc" TEXT NOT NULL,
    "configured_fields" TEXT[],
    "status" "carrier_account_status" NOT NULL DEFAULT 'ACTIVE',
    "inbound_key_hash" CHAR(64) NOT NULL,
    "inbound_key_enc" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carrier_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carrier_status_rule" (
    "carrier_code" VARCHAR(32) NOT NULL,
    "phrase_key" VARCHAR(255) NOT NULL,
    "canonical_status" "canonical_status" NOT NULL,

    CONSTRAINT "carrier_status_rule_pkey" PRIMARY KEY ("carrier_code","phrase_key")
);

-- CreateTable
CREATE TABLE "rate_bucket" (
    "key" VARCHAR(80) NOT NULL,
    "tokens" DOUBLE PRECISION NOT NULL,
    "refilled_at" TIMESTAMPTZ(3) NOT NULL,
    "blocked_until" TIMESTAMPTZ(3),

    CONSTRAINT "rate_bucket_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "shipment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "carrier_code" VARCHAR(32) NOT NULL,
    "tracking_number" VARCHAR(64) NOT NULL,
    "public_id" CHAR(22) NOT NULL,
    "reference" VARCHAR(100),
    "title" VARCHAR(120),
    "current_status" "canonical_status" NOT NULL DEFAULT 'UNKNOWN',
    "current_event_id" UUID,
    "status_sequence" INTEGER NOT NULL DEFAULT 0,
    "status_changed_at" TIMESTAMPTZ(3),
    "last_event_at" TIMESTAMPTZ(3),
    "last_location" VARCHAR(200),
    "time_scale" INTEGER NOT NULL DEFAULT 1,
    "next_poll_at" TIMESTAMPTZ(3),
    "last_polled_at" TIMESTAMPTZ(3),
    "unchanged_polls" INTEGER NOT NULL DEFAULT 0,
    "poll_failures" INTEGER NOT NULL DEFAULT 0,
    "poll_lease_token" UUID,
    "poll_lease_until" TIMESTAMPTZ(3),
    "refresh_requested_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "carrier_code" VARCHAR(32) NOT NULL,
    "canonical_status" "canonical_status" NOT NULL,
    "raw_status" VARCHAR(255) NOT NULL,
    "raw_status_norm" VARCHAR(255) NOT NULL,
    "remark" VARCHAR(1000),
    "location" VARCHAR(200),
    "location_norm" VARCHAR(200) NOT NULL DEFAULT '',
    "event_time" TIMESTAMPTZ(3) NOT NULL,
    "dedupe_time" TIMESTAMPTZ(0) NOT NULL,
    "event_hash" CHAR(64) NOT NULL,
    "mapping_id" UUID NOT NULL,
    "raw_payload_id" UUID,
    "source" "payload_source" NOT NULL,
    "arrival_seq" BIGINT GENERATED BY DEFAULT AS IDENTITY,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_payload" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "carrier_code" VARCHAR(32) NOT NULL,
    "shipment_id" UUID,
    "source" "payload_source" NOT NULL,
    "payload" JSONB NOT NULL,
    "state" "payload_state" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(300),
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "raw_payload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_mapping" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "carrier_code" VARCHAR(32) NOT NULL,
    "phrase_key" VARCHAR(255) NOT NULL,
    "example" VARCHAR(255) NOT NULL,
    "canonical_status" "canonical_status" NOT NULL,
    "suggested_status" "canonical_status",
    "source" "mapping_source" NOT NULL,
    "confidence" DECIMAL(4,3) NOT NULL,
    "reviewed" BOOLEAN NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "applied_version" INTEGER NOT NULL DEFAULT 1,
    "ai_state" "ai_state" NOT NULL,
    "ai_failures" INTEGER NOT NULL DEFAULT 0,
    "ai_next_attempt_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "status_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_insight" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "type" "insight_type" NOT NULL,
    "anchor_event_id" UUID NOT NULL,
    "state" "insight_state" NOT NULL DEFAULT 'OPEN',
    "details" JSONB NOT NULL,
    "category" "failure_category",
    "explanation" VARCHAR(300) NOT NULL,
    "explanation_source" "explanation_source" NOT NULL,
    "ai_state" "ai_state" NOT NULL,
    "ai_failures" INTEGER NOT NULL DEFAULT 0,
    "ai_next_attempt_at" TIMESTAMPTZ(3),
    "detected_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "shipment_insight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_stat" (
    "carrier_code" VARCHAR(32) NOT NULL,
    "status" "canonical_status" NOT NULL,
    "sample_count" INTEGER NOT NULL,
    "p50_seconds" INTEGER NOT NULL,
    "p95_seconds" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transit_stat_pkey" PRIMARY KEY ("carrier_code","status")
);

-- CreateTable
CREATE TABLE "webhook_endpoint" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "description" VARCHAR(200),
    "events" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "disabled_reason" "endpoint_disabled_reason",
    "secret_enc" TEXT NOT NULL,
    "previous_secret_enc" TEXT,
    "previous_secret_expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "webhook_endpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "shipment_id" UUID,
    "type" VARCHAR(40) NOT NULL,
    "dedupe_key" VARCHAR(100) NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_delivery" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "replay_of" UUID,
    "status" "delivery_status" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "response_code" INTEGER,
    "last_error" VARCHAR(40),
    "next_attempt_at" TIMESTAMPTZ(3),
    "lease_until" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_attempt" (
    "delivery_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "duration_ms" INTEGER,
    "response_code" INTEGER,
    "error" VARCHAR(40),
    "response_excerpt" VARCHAR(500),

    CONSTRAINT "webhook_attempt_pkey" PRIMARY KEY ("delivery_id","attempt")
);

-- CreateTable
CREATE TABLE "simulator_journey" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "tracking_number" VARCHAR(64) NOT NULL,
    "scenario" "simulator_scenario" NOT NULL,
    "channel" "simulator_channel" NOT NULL,
    "time_scale" INTEGER NOT NULL,
    "seed" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "next_push_at" TIMESTAMPTZ(3),
    "pushed_steps" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "simulator_journey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_receiver" (
    "tenant_id" UUID NOT NULL,
    "token" CHAR(48) NOT NULL,
    "mode" "test_receiver_mode" NOT NULL DEFAULT 'OK',

    CONSTRAINT "test_receiver_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "test_receiver_message" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "webhook_id" VARCHAR(100),
    "signature_valid" BOOLEAN NOT NULL,
    "responded_with" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "test_receiver_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_request" (
    "id" UUID NOT NULL,
    "purpose" VARCHAR(40) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "input_hash" CHAR(64) NOT NULL,
    "success" BOOLEAN NOT NULL,
    "error_code" VARCHAR(40),
    "latency_ms" INTEGER NOT NULL,
    "prompt_tokens" INTEGER,
    "completion_tokens" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_cache" (
    "input_hash" CHAR(64) NOT NULL,
    "purpose" VARCHAR(40) NOT NULL,
    "response" JSONB NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_cache_pkey" PRIMARY KEY ("input_hash")
);

-- CreateTable
CREATE TABLE "scheduled_task" (
    "name" VARCHAR(60) NOT NULL,
    "next_run_at" TIMESTAMPTZ(3) NOT NULL,
    "last_run_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(300),

    CONSTRAINT "scheduled_task_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "app_user_email_key" ON "app_user"("email");

-- CreateIndex
CREATE INDEX "app_user_tenant_id_created_at_id_idx" ON "app_user"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "refresh_token_token_hash_key" ON "refresh_token"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_token_family_id_idx" ON "refresh_token"("family_id");

-- CreateIndex
CREATE INDEX "refresh_token_user_id_idx" ON "refresh_token"("user_id");

-- CreateIndex
CREATE INDEX "refresh_token_expires_at_idx" ON "refresh_token"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_key_prefix_key" ON "api_key"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "api_key_key_hash_key" ON "api_key"("key_hash");

-- CreateIndex
CREATE INDEX "api_key_tenant_id_created_at_id_idx" ON "api_key"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "carrier_hook_slug_key" ON "carrier"("hook_slug");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_account_inbound_key_hash_key" ON "carrier_account"("inbound_key_hash");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_account_tenant_id_carrier_code_key" ON "carrier_account"("tenant_id", "carrier_code");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_public_id_key" ON "shipment"("public_id");

-- CreateIndex
CREATE INDEX "shipment_tenant_id_created_at_id_idx" ON "shipment"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "shipment_tenant_id_current_status_created_at_id_idx" ON "shipment"("tenant_id", "current_status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "shipment_tenant_id_reference_idx" ON "shipment"("tenant_id", "reference");

-- CreateIndex
CREATE INDEX "shipment_carrier_code_tracking_number_idx" ON "shipment"("carrier_code", "tracking_number");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_tenant_id_carrier_code_tracking_number_key" ON "shipment"("tenant_id", "carrier_code", "tracking_number");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_event_arrival_seq_key" ON "tracking_event"("arrival_seq");

-- CreateIndex
CREATE INDEX "tracking_event_shipment_id_event_time_arrival_seq_idx" ON "tracking_event"("shipment_id", "event_time" DESC, "arrival_seq" DESC);

-- CreateIndex
CREATE INDEX "tracking_event_shipment_id_raw_status_norm_dedupe_time_idx" ON "tracking_event"("shipment_id", "raw_status_norm", "dedupe_time");

-- CreateIndex
CREATE INDEX "tracking_event_mapping_id_id_idx" ON "tracking_event"("mapping_id", "id");

-- CreateIndex
CREATE INDEX "tracking_event_carrier_code_event_time_idx" ON "tracking_event"("carrier_code", "event_time");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_event_shipment_id_event_hash_key" ON "tracking_event"("shipment_id", "event_hash");

-- CreateIndex
CREATE INDEX "raw_payload_tenant_id_received_at_idx" ON "raw_payload"("tenant_id", "received_at" DESC);

-- CreateIndex
CREATE INDEX "raw_payload_shipment_id_idx" ON "raw_payload"("shipment_id");

-- CreateIndex
CREATE INDEX "status_mapping_tenant_id_reviewed_created_at_id_idx" ON "status_mapping"("tenant_id", "reviewed", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "status_mapping_tenant_id_carrier_code_phrase_key_key" ON "status_mapping"("tenant_id", "carrier_code", "phrase_key");

-- CreateIndex
CREATE INDEX "shipment_insight_tenant_id_type_state_detected_at_id_idx" ON "shipment_insight"("tenant_id", "type", "state", "detected_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "shipment_insight_shipment_id_type_anchor_event_id_key" ON "shipment_insight"("shipment_id", "type", "anchor_event_id");

-- CreateIndex
CREATE INDEX "webhook_endpoint_tenant_id_created_at_id_idx" ON "webhook_endpoint"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_event_dedupe_key_key" ON "webhook_event"("dedupe_key");

-- CreateIndex
CREATE INDEX "webhook_delivery_tenant_id_created_at_id_idx" ON "webhook_delivery"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "webhook_delivery_endpoint_id_created_at_id_idx" ON "webhook_delivery"("endpoint_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "webhook_delivery_event_id_idx" ON "webhook_delivery"("event_id");

-- CreateIndex
CREATE UNIQUE INDEX "simulator_journey_tracking_number_key" ON "simulator_journey"("tracking_number");

-- CreateIndex
CREATE INDEX "simulator_journey_tenant_id_ends_at_idx" ON "simulator_journey"("tenant_id", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "test_receiver_token_key" ON "test_receiver"("token");

-- CreateIndex
CREATE INDEX "test_receiver_message_tenant_id_received_at_id_idx" ON "test_receiver_message"("tenant_id", "received_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "ai_request_created_at_idx" ON "ai_request"("created_at");

-- AddForeignKey
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_token" ADD CONSTRAINT "refresh_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_runtime" ADD CONSTRAINT "carrier_runtime_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_account" ADD CONSTRAINT "carrier_account_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_account" ADD CONSTRAINT "carrier_account_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carrier_status_rule" ADD CONSTRAINT "carrier_status_rule_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_event" ADD CONSTRAINT "tracking_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_event" ADD CONSTRAINT "tracking_event_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_event" ADD CONSTRAINT "tracking_event_mapping_id_fkey" FOREIGN KEY ("mapping_id") REFERENCES "status_mapping"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_event" ADD CONSTRAINT "tracking_event_raw_payload_id_fkey" FOREIGN KEY ("raw_payload_id") REFERENCES "raw_payload"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_mapping" ADD CONSTRAINT "status_mapping_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_mapping" ADD CONSTRAINT "status_mapping_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_mapping" ADD CONSTRAINT "status_mapping_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_insight" ADD CONSTRAINT "shipment_insight_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_insight" ADD CONSTRAINT "shipment_insight_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_insight" ADD CONSTRAINT "shipment_insight_anchor_event_id_fkey" FOREIGN KEY ("anchor_event_id") REFERENCES "tracking_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_stat" ADD CONSTRAINT "transit_stat_carrier_code_fkey" FOREIGN KEY ("carrier_code") REFERENCES "carrier"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoint" ADD CONSTRAINT "webhook_endpoint_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "webhook_endpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "webhook_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_replay_of_fkey" FOREIGN KEY ("replay_of") REFERENCES "webhook_delivery"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_attempt" ADD CONSTRAINT "webhook_attempt_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "webhook_delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulator_journey" ADD CONSTRAINT "simulator_journey_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_receiver" ADD CONSTRAINT "test_receiver_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_receiver_message" ADD CONSTRAINT "test_receiver_message_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "test_receiver"("tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The statements below cannot be expressed in the Prisma schema.

-- At most one demo workspace.
CREATE UNIQUE INDEX "tenant_is_demo_key" ON "tenant"("is_demo") WHERE "is_demo";

ALTER TABLE "shipment" ADD CONSTRAINT "shipment_time_scale_check" CHECK ("time_scale" BETWEEN 1 AND 1440);
ALTER TABLE "status_mapping" ADD CONSTRAINT "status_mapping_confidence_check" CHECK ("confidence" BETWEEN 0 AND 1);

-- Prefix search by tracking number.
CREATE INDEX "shipment_tracking_number_prefix_idx" ON "shipment"("tenant_id", "tracking_number" varchar_pattern_ops);

-- Work queues: only rows that wait are indexed.
CREATE INDEX "shipment_due_poll_idx" ON "shipment"("next_poll_at") WHERE "next_poll_at" IS NOT NULL;
CREATE INDEX "raw_payload_pending_idx" ON "raw_payload"("received_at") WHERE "state" = 'PENDING';
CREATE INDEX "status_mapping_ai_pending_idx" ON "status_mapping"("ai_next_attempt_at") WHERE "ai_state" = 'PENDING';
CREATE INDEX "status_mapping_unapplied_idx" ON "status_mapping"("updated_at") WHERE "applied_version" < "version";
CREATE INDEX "shipment_insight_ai_pending_idx" ON "shipment_insight"("ai_next_attempt_at") WHERE "ai_state" = 'PENDING';
CREATE INDEX "webhook_delivery_due_idx" ON "webhook_delivery"("next_attempt_at") WHERE "status" IN ('PENDING', 'RETRYING');
CREATE INDEX "webhook_delivery_lease_idx" ON "webhook_delivery"("lease_until") WHERE "status" = 'IN_PROGRESS';
CREATE INDEX "simulator_journey_next_push_idx" ON "simulator_journey"("next_push_at") WHERE "next_push_at" IS NOT NULL;

-- One original delivery per event and endpoint. Replays are extra rows.
CREATE UNIQUE INDEX "webhook_delivery_original_key" ON "webhook_delivery"("endpoint_id", "event_id") WHERE "replay_of" IS NULL;
