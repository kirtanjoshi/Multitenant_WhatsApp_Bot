import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { UserContext } from '../../core/context/user-context';
import { McpGatewayService } from './mcp-gateway.service';

/**
 * JWT-authenticated endpoint for the dashboard to discover tools on a user's
 * own MCP integration before selecting which tools to allowlist.
 */
@Controller('integrations')
export class IntegrationMcpController {
  constructor(
    private readonly userContext: UserContext,
    private readonly mcp: McpGatewayService,
  ) {}

  @Post(':id/discover')
  @HttpCode(HttpStatus.OK)
  discover(@Param('id', ParseUUIDPipe) id: string) {
    const userId = this.userContext.getUserId();
    if (!userId) throw new UnauthorizedException();
    return this.mcp.discoverTools(userId, id);
  }
}
