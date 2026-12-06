import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueModule } from './common/queue/queue.module';
import { AppConfig } from './config/app.config';
import { GlobalAuthGuard } from './core/http/guards/global-auth.guard';
import { ResponseTransformInterceptor } from './core/http/interceptors/response-transform.interceptor';
import { HealthModule } from './health/health.module';
import { ZenithModule } from './integrations/zenith/zenith.module';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: AppConfig.database.host,
      port: AppConfig.database.port,
      database: AppConfig.database.name,
      username: AppConfig.database.user,
      password: AppConfig.database.password,
      logging: AppConfig.database.queryLogging,
      autoLoadEntities: true,
      synchronize: false, // schema changes go through migrations
    }),
    JwtModule.register({
      global: true,
      secret: AppConfig.jwt.secret,
      signOptions: { expiresIn: AppConfig.jwt.expiresIn as never },
    }),
    QueueModule.register(),
    HealthModule,
    ZenithModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: GlobalAuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseTransformInterceptor },
  ],
})
export class AppModule {}
