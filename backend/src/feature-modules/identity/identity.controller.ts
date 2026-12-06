import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from './admin.guard';
import { CreateUserDto } from './dto/create-user.dto';
import { IdentityService } from './identity.service';

/** Trusted onboarding: admin creates the user and hands them a one-time link code. */
@Controller('admin/identity')
@UseGuards(AdminGuard)
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get('users')
  listUsers() {
    return this.identity.listUsersWithIdentities();
  }

  @Post('users')
  async createUser(@Body() dto: CreateUserDto) {
    const user = await this.identity.createUser(dto.displayName);
    const { code, expiresAt } = await this.identity.createLinkCode(user.id);
    return { userId: user.id, linkCode: code, expiresAt };
  }

  @Post('users/:id/link-codes')
  async createLinkCode(@Param('id', ParseUUIDPipe) id: string) {
    const { code, expiresAt } = await this.identity.createLinkCode(id);
    return { linkCode: code, expiresAt };
  }
}
