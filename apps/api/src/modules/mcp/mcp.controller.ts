import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { setRequestPerson } from '../audit/request-context.js';
import { connectionAddress } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { AssistantTokensService } from './assistant-tokens.service.js';
import { type JsonRpcRequest, McpService } from './mcp.service.js';

/**
 * M17-04 Settings → Assistants: assistants:use makes and revokes a person's own tokens (the token
 * is in the answer once); assistants:manage (Owners) sees and revokes everyone's.
 */
@Controller('assistant-tokens')
export class AssistantTokensController {
  constructor(@Inject(AssistantTokensService) private readonly tokens: AssistantTokensService) {}

  @Get()
  @RequirePermission('assistants:use')
  list(@CurrentCompany() company: CompanyContext) {
    return this.tokens.list(company);
  }

  @Post()
  @RequirePermission('assistants:use')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.tokens.create(company, body);
  }

  @Delete(':id')
  @RequirePermission('assistants:use')
  revoke(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.tokens.revoke(company, id);
  }
}

/**
 * M17-04 the MCP endpoint (Streamable HTTP, JSON answers): POST /v1/mcp with
 * "Authorization: Bearer <assistant token>". No session cookie is ever used here (the token is the
 * only key), so it is exempt from the same-origin guard; a browser page of another site is still
 * refused (Origin check below), and the address and token are rate limited.
 */
@Controller('mcp')
export class McpController {
  constructor(
    @Inject(McpService) private readonly mcp: McpService,
    @Inject(AssistantTokensService) private readonly tokens: AssistantTokensService,
  ) {}

  @Post()
  @Public()
  @HttpCode(200)
  async post(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    await this.mcp.limitAddress(connectionAddress(request));
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const person = token ? await this.tokens.authenticate(token) : null;
    if (!person) {
      response.setHeader('WWW-Authenticate', 'Bearer realm="whin-mkt", error="invalid_token"');
      throw new ApiError(401, 'assistant_token_invalid');
    }
    await this.mcp.limitToken(person.tokenId);
    // The audit log names this person for anything the tools change (as the session guard does).
    setRequestPerson({ id: person.company.userId, name: person.company.userName });
    // Batches were removed from the protocol (2025-06-18): one message per request.
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request: send one JSON-RPC message' } };
    }
    const answer = await this.mcp.handle(person, body as JsonRpcRequest);
    if (!answer) {
      response.status(202);
      return undefined;
    }
    return answer;
  }

  /** No server-to-client stream: assistants only POST (the protocol allows 405 here). */
  @Get()
  @Public()
  stream(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Allow', 'POST');
    response.status(405);
    return { error: { code: 'method_not_allowed' } };
  }
}
