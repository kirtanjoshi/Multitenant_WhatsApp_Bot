import { MigrationInterface, QueryRunner } from 'typeorm';

export class CodingBridgePersistence1796600000000 implements MigrationInterface {
  name = 'CodingBridgePersistence1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "bridge_projects" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "name" character varying(80) NOT NULL, "rootPath" character varying(500) NOT NULL, "runner" character varying(20) NOT NULL DEFAULT 'antigravity', "antigravityProjectId" character varying(120), "enabled" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_bridge_projects_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_projects_userId" ON "bridge_projects" ("userId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bridge_projects_userId_name_ci" ON "bridge_projects" ("userId", LOWER("name"))`,
    );

    await queryRunner.query(
      `CREATE TABLE "bridge_jobs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "projectId" uuid NOT NULL, "projectName" character varying(80) NOT NULL, "workingDir" character varying(500) NOT NULL, "runner" character varying(20) NOT NULL, "replyChatId" character varying(120), "conversationId" character varying(120), "inboundMessageId" character varying(200), "prompt" text NOT NULL, "status" character varying(30) NOT NULL, "summary" text, "error" character varying(500), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "startedAt" TIMESTAMP WITH TIME ZONE, "finishedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_bridge_jobs_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_jobs_userId" ON "bridge_jobs" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_jobs_projectId" ON "bridge_jobs" ("projectId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_jobs_conversationId" ON "bridge_jobs" ("conversationId")`,
    );

    await queryRunner.query(
      `CREATE TABLE "bridge_approvals" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying(16) NOT NULL, "userId" uuid NOT NULL, "jobId" uuid NOT NULL, "toolName" character varying(100) NOT NULL, "actionPreview" text NOT NULL, "status" character varying(20) NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "consumedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_bridge_approvals_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bridge_approvals_code" ON "bridge_approvals" ("code")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_approvals_userId" ON "bridge_approvals" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bridge_approvals_jobId" ON "bridge_approvals" ("jobId")`,
    );

    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" ADD "selectedProjectId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" ADD "selectedConversationId" character varying(120)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" DROP COLUMN "selectedConversationId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" DROP COLUMN "selectedProjectId"`,
    );

    await queryRunner.query(`DROP INDEX "public"."IDX_bridge_approvals_jobId"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bridge_approvals_userId"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_bridge_approvals_code"`);
    await queryRunner.query(`DROP TABLE "bridge_approvals"`);

    await queryRunner.query(
      `DROP INDEX "public"."IDX_bridge_jobs_conversationId"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_bridge_jobs_projectId"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_bridge_jobs_userId"`);
    await queryRunner.query(`DROP TABLE "bridge_jobs"`);

    await queryRunner.query(
      `DROP INDEX "public"."IDX_bridge_projects_userId_name_ci"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_bridge_projects_userId"`);
    await queryRunner.query(`DROP TABLE "bridge_projects"`);
  }
}
