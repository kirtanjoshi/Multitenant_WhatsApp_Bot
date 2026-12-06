import { MigrationInterface, QueryRunner } from 'typeorm';

export class Routing1796536723383 implements MigrationInterface {
  name = 'Routing1796536723383';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "conversation_contexts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "conversationId" character varying(100) NOT NULL, "selectedIntegrationId" character varying(100), "recentTurns" jsonb NOT NULL DEFAULT '[]', "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_57ab195661632be38c414b03502" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3f449f12e9967bca6e15888c58" ON "conversation_contexts" ("expiresAt") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_646dac0f8c7e3b776f68329c1a" ON "conversation_contexts" ("userId", "conversationId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" ADD CONSTRAINT "FK_d69ab52a8687fcd1d2373ade63d" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "conversation_contexts" DROP CONSTRAINT "FK_d69ab52a8687fcd1d2373ade63d"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_646dac0f8c7e3b776f68329c1a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3f449f12e9967bca6e15888c58"`,
    );
    await queryRunner.query(`DROP TABLE "conversation_contexts"`);
  }
}
