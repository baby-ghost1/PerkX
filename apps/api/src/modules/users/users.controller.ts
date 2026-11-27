import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { updateProfileSchema, type UpdateProfileInput } from '@perkx/contracts';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { requestMeta } from '../../common/http/request-meta';
import { CryptoService } from '../../common/security/crypto.service';
import { UsersService } from './users.service';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly crypto: CryptoService,
  ) {}

  @Get('me')
  async me(@CurrentAuth() auth: RequestAuth) {
    return { data: await this.users.getProfile(auth.user.id) };
  }

  @Patch('me')
  async update(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput,
  ) {
    return { data: await this.users.updateProfile(auth.user.id, body) };
  }
}
