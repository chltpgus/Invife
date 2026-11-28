import { ArgumentsHost, BadRequestException, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { HttpError, errorBody, mapDatabaseError } from '../http';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(thrown: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const parseFailure = thrown instanceof SyntaxError || thrown instanceof BadRequestException;
    // 없는 경로·메서드는 Nest 가 NotFoundException 등을 던진다. 예전에는 이것도 503 이 됐다(/health 503 의 원인).
    const framework = !parseFailure && thrown instanceof HttpException ? fromFramework(thrown) : null;
    const error =
      thrown instanceof HttpError
        ? thrown
        : parseFailure
          ? new HttpError(400, 'validation')
          : framework ?? mapDatabaseError(thrown) ?? new HttpError(503, 'unavailable');
    if (!(thrown instanceof HttpError) && !parseFailure && !framework && !mapDatabaseError(thrown)) {
      console.error(thrown instanceof Error ? thrown.message : 'error');
    }
    const result = errorBody(error);
    if (result.retryAfter !== undefined) response.setHeader('Retry-After', String(result.retryAfter));
    const etag = typeof result.body.etag === 'string' ? result.body.etag : null;
    if (etag) response.setHeader('ETag', `"${etag}"`);
    response.status(result.status).json(result.body);
  }
}

function fromFramework(thrown: HttpException): HttpError {
  const status = thrown.getStatus();
  if (status === 404 || status === 405) return new HttpError(404, 'not_found');
  if (status === 401) return new HttpError(401, 'unauthorized');
  if (status === 403) return new HttpError(403, 'forbidden');
  if (status >= 400 && status < 500) return new HttpError(400, 'validation');
  return new HttpError(503, 'unavailable');
}
