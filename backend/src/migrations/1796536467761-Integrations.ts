import { MigrationInterface, QueryRunner } from 'typeorm';

export class Integrations1796536467761 implements MigrationInterface {
  name = 'Integrations1796536467761';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "integrations" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "type" character varying(20) NOT NULL, "friendlyName" character varying(100) NOT NULL, "enabled" boolean NOT NULL DEFAULT true, "allowedTools" text array NOT NULL DEFAULT '{}', "credentialRef" uuid, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "revokedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_9adcdc6d6f3922535361ce641e8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c32758a01d05d0d1da56fa46ae" ON "integrations" ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_09256a95800c067479beee847e" ON "integrations" ("userId", "friendlyName") WHERE "revokedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "integration_credentials" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "integrationId" uuid NOT NULL, "keyId" character varying(64) NOT NULL, "iv" character varying(32) NOT NULL, "tag" character varying(32) NOT NULL, "ciphertext" text NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "REL_0700e63fa1cc742ae7307fe09a" UNIQUE ("integrationId"), CONSTRAINT "PK_601cd417b22e08cfbd85ba05445" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_0700e63fa1cc742ae7307fe09a" ON "integration_credentials" ("integrationId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "integration_credentials" ADD CONSTRAINT "FK_0700e63fa1cc742ae7307fe09a0" FOREIGN KEY ("integrationId") REFERENCES "integrations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "integration_credentials" DROP CONSTRAINT "FK_0700e63fa1cc742ae7307fe09a0"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0700e63fa1cc742ae7307fe09a"`,
    );
    await queryRunner.query(`DROP TABLE "integration_credentials"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_09256a95800c067479beee847e"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c32758a01d05d0d1da56fa46ae"`,
    );
    await queryRunner.query(`DROP TABLE "integrations"`);
  }
}
