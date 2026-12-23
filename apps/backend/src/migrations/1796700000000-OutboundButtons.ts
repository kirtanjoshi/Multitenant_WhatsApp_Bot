import { MigrationInterface, QueryRunner } from 'typeorm';

export class OutboundButtons1796700000000 implements MigrationInterface {
  name = 'OutboundButtons1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "outbound_messages" ADD "buttons" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "outbound_messages" DROP COLUMN "buttons"`,
    );
  }
}
