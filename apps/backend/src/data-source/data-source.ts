import { DataSource } from 'typeorm';
import { AppConfig } from '../config/app.config';

// .ts under ts-node (migration CLI), .js from dist
const ext = __filename.endsWith('.ts') ? 'ts' : 'js';

/** Used only by the TypeORM CLI (migration:*). The app itself never syncs the schema. */
export default new DataSource({
  type: 'postgres',
  host: AppConfig.database.host,
  port: AppConfig.database.port,
  database: AppConfig.database.name,
  username: AppConfig.database.user,
  password: AppConfig.database.password,
  entities: [`${__dirname}/../**/*.entity.${ext}`],
  migrations: [`${__dirname}/../migrations/[0-9]*.${ext}`],
  migrationsTableName: 'migrations',
  synchronize: false,
});
