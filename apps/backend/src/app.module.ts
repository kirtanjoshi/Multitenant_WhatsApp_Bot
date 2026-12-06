import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueModule } from './common/queue/queue.module';
import { AppConfig } from './config/app.config';
import { ContextModule } from './core/context/context.module';
import { INTEGRATION_OWNERSHIP } from './core/context/integration-ownership';
import { GlobalAuthGuard } from './core/http/guards/global-auth.guard';
import { ResponseTransformInterceptor } from './core/http/interceptors/response-transform.interceptor';
import { AuthMiddleware } from './core/middleware/auth.middleware';
import { IntegrationContextMiddleware } from './core/middleware/integration-context.middleware';
import { UserContextMiddleware } from './core/middleware/user-context.middleware';
import { AutomationModule } from './feature-modules/automation/automation.module';
import { CodingBridgeModule } from './feature-modules/coding-bridge/coding-bridge.module';
import { ControlPlaneModule } from './feature-modules/control-plane/control-plane.module';
import { IdentityModule } from './feature-modules/identity/identity.module';
import { IdentityService } from './feature-modules/identity/identity.service';
import { IntegrationModule } from './feature-modules/integration/integration.module';
import { IntegrationService } from './feature-modules/integration/integration.service';
import { MessagingModule } from './feature-modules/messaging/messaging.module';
import { ProductivityModule } from './feature-modules/productivity/productivity.module';
import { InboundRouter } from './feature-modules/routing/inbound-router.service';
import { RoutingModule } from './feature-modules/routing/routing.module';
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
    ContextModule,
    QueueModule.register(),
    HealthModule,
    ZenithModule,
    IdentityModule,
    AutomationModule,
    IntegrationModule,
    MessagingModule.register({
      imports: [IdentityModule, RoutingModule],
      senderResolver: IdentityService,
      inboundHandler: InboundRouter,
    }),
    ControlPlaneModule,
    ProductivityModule,
    CodingBridgeModule,
  ],
  providers: [
    { provide: INTEGRATION_OWNERSHIP, useExisting: IntegrationService },
    { provide: APP_GUARD, useClass: GlobalAuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseTransformInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // order matters: JWT -> user context -> integration (needs the user)
    consumer
      .apply(
        AuthMiddleware,
        UserContextMiddleware,
        IntegrationContextMiddleware,
      )
      .forRoutes('*');
  }
}
