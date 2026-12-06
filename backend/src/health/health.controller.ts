import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { ResponseTransformInterceptorIgnore } from '../core/http/interceptors/response-transform.interceptor';
import { Public } from '../utils/decorators/public.decorator';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
  ) {}

  @Public()
  @Get()
  @HealthCheck()
  @ResponseTransformInterceptorIgnore()
  check() {
    return this.health.check([() => this.db.pingCheck('database')]);
  }
}
