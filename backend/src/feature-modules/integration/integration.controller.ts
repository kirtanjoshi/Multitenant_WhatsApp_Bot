import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  CreateIntegrationDto,
  IntegrationView,
  toIntegrationView,
  UpdateIntegrationDto,
} from './integration.dto';
import { IntegrationService } from './integration.service';

/** JWT-protected by the global guard; the user always comes from context. */
@Controller('integrations')
export class IntegrationController {
  constructor(private readonly integrations: IntegrationService) {}

  @Post()
  async create(@Body() dto: CreateIntegrationDto): Promise<IntegrationView> {
    const created = await this.integrations.connect(
      dto.type,
      dto.friendlyName,
      dto.credentials,
    );
    return toIntegrationView(created);
  }

  @Get()
  async list(): Promise<IntegrationView[]> {
    return (await this.integrations.findAll()).map(toIntegrationView);
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<IntegrationView> {
    return toIntegrationView(await this.integrations.findOne(id));
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateIntegrationDto,
  ): Promise<IntegrationView> {
    return toIntegrationView(await this.integrations.modify(id, dto));
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@Param('id') id: string): Promise<void> {
    await this.integrations.revoke(id);
  }
}
