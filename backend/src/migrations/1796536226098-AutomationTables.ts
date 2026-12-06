import { MigrationInterface, QueryRunner } from 'typeorm';

export class AutomationTables1796536226098 implements MigrationInterface {
  name = 'AutomationTables1796536226098';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "outbound_messages" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "recipientSenderId" character varying(100) NOT NULL, "text" text NOT NULL, "idempotencyKey" character varying(200) NOT NULL, "status" character varying(20) NOT NULL DEFAULT 'pending', "providerMessageId" character varying(200), "attempts" integer NOT NULL DEFAULT '0', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0a03db3e2f04f9f33e6daa597ff" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_22c7d170cf4b049fb5425790c2" ON "outbound_messages" ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_8321329bdf256f3d3b51b616de" ON "outbound_messages" ("idempotencyKey") `,
    );
    await queryRunner.query(
      `CREATE TABLE "job_records" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "integration" character varying(100) NOT NULL, "tool" character varying(100) NOT NULL, "arguments" jsonb NOT NULL DEFAULT '{}', "status" character varying(20) NOT NULL DEFAULT 'accepted', "attempt" integer NOT NULL DEFAULT '0', "correlationId" character varying(100), "error" character varying(300), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "startedAt" TIMESTAMP WITH TIME ZONE, "finishedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_96c143f9b1f345d066152db9a5d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_510224a6d2d0e532a0027cb39e" ON "job_records" ("userId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c6526ceeb5ddbcce59248bc257" ON "job_records" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2c8675a890cfbd58ca3148a991" ON "job_records" ("correlationId") `,
    );
    await queryRunner.query(
      `CREATE TABLE "audit_events" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid, "actor" character varying(100) NOT NULL, "action" character varying(100) NOT NULL, "target" character varying(200) NOT NULL, "decision" character varying(50) NOT NULL, "outcome" character varying(50) NOT NULL, "correlationId" character varying(100), "metadata" jsonb NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_910f64d901a5c3e9878f0d4a407" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ca95e8c5e5130e53ea849bbe18" ON "audit_events" ("userId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e9ea5736b5b90191ee3567b740" ON "audit_events" ("correlationId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_05b75319bc790c3364550ab38c" ON "audit_events" ("expiresAt") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_05b75319bc790c3364550ab38c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e9ea5736b5b90191ee3567b740"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ca95e8c5e5130e53ea849bbe18"`,
    );
    await queryRunner.query(`DROP TABLE "audit_events"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_2c8675a890cfbd58ca3148a991"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c6526ceeb5ddbcce59248bc257"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_510224a6d2d0e532a0027cb39e"`,
    );
    await queryRunner.query(`DROP TABLE "job_records"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8321329bdf256f3d3b51b616de"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_22c7d170cf4b049fb5425790c2"`,
    );
    await queryRunner.query(`DROP TABLE "outbound_messages"`);
  }
}
