import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitIdentity1796535958252 implements MigrationInterface {
  name = 'InitIdentity1796535958252';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "displayName" character varying(120) NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'active', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "whatsapp_identities" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "senderId" character varying(128) NOT NULL, "verifiedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_68e7ccd7636a1b38ee666377046" UNIQUE ("senderId"), CONSTRAINT "PK_f8c962a1260f1b6874a8da22eb9" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2a71c8e7dcad50115709fd294d" ON "whatsapp_identities" ("userId") `,
    );
    await queryRunner.query(
      `CREATE TABLE "link_codes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "codeHash" character(64) NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "consumedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_8ffedf36354a3f1445282b48ac2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fcaab69a81dda8975e67589abb" ON "link_codes" ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_ba8eb7fd38f5d6c69d10c9871d" ON "link_codes" ("codeHash") `,
    );
    await queryRunner.query(
      `ALTER TABLE "whatsapp_identities" ADD CONSTRAINT "FK_2a71c8e7dcad50115709fd294d0" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "link_codes" ADD CONSTRAINT "FK_fcaab69a81dda8975e67589abb8" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "link_codes" DROP CONSTRAINT "FK_fcaab69a81dda8975e67589abb8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "whatsapp_identities" DROP CONSTRAINT "FK_2a71c8e7dcad50115709fd294d0"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ba8eb7fd38f5d6c69d10c9871d"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fcaab69a81dda8975e67589abb"`,
    );
    await queryRunner.query(`DROP TABLE "link_codes"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_2a71c8e7dcad50115709fd294d"`,
    );
    await queryRunner.query(`DROP TABLE "whatsapp_identities"`);
    await queryRunner.query(`DROP TABLE "users"`);
  }
}
