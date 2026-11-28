import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { bearer, createTokenVerifier, type AuthClaims, type TokenVerifier } from '../auth/jwt';
import { HttpError } from '../http';
import { APP_DEPS, type AppDeps } from './runtime';

export const PUBLIC_ROUTE = 'invife:public-route';
export const PublicRoute = () => SetMetadata(PUBLIC_ROUTE, true);

export type AuthenticatedRequest = Request & { claims: AuthClaims };

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly verify: TokenVerifier;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_DEPS) deps: AppDeps,
  ) {
    // HS256 은 SUPABASE_JWT_SECRET, ES256·RS256 은 SUPABASE_URL 의 JWKS. 둘 다 없으면 모두 401.
    this.verify = createTokenVerifier({ jwtSecret: deps.config.jwtSecret, jwksUrl: deps.config.jwksUrl });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()])) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = bearer(request.headers.authorization);
    if (!token) throw new HttpError(401, 'unauthorized');
    try {
      request.claims = await this.verify(token);
      return true;
    } catch {
      throw new HttpError(401, 'unauthorized');
    }
  }
}

export function claims(request: AuthenticatedRequest): AuthClaims {
  return request.claims;
}
