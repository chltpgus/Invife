// 호스트 삭제 안내·운영 예산 알림을 보내는 자리.
// 어떤 채널로 보낼지(이메일·카카오·인앱)는 아직 정하지 않았다. 그래서 기본은 로그만 남기는 구현이고,
// 웹훅 URL 이 있으면 그 URL 로 JSON 을 POST 한다. 채널이 정해지면 Notifier 구현만 바꾼다.

export type NoticeKind = 'purge_soon' | 'budget_alert';

export type NoticeMessage = {
  kind: NoticeKind;
  /** outbox 의 channel 값. 예: kakao_email, ops */
  channel: string;
  /** 받는 주소. 운영 알림처럼 주소가 필요 없으면 null */
  to: string | null;
  subject: string;
  body: string;
  /** 웹훅 수신 측이 쓰는 부가 정보. 개인정보·토큰은 넣지 않는다. */
  meta?: Record<string, unknown>;
  /** 있으면 웹훅 본문을 이 객체 그대로 보낸다(예산 알림). 없으면 kind·channel·to·subject·body·meta. */
  payload?: Record<string, unknown>;
};

export type DeliveryStatus = 'sent' | 'skipped' | 'failed';

export interface Notifier {
  readonly name: string;
  send(message: NoticeMessage): Promise<DeliveryStatus>;
}

type Log = (line: string) => void;

/** 주소 앞 두 글자와 도메인만 남긴다. */
export function maskAddress(address: string | null): string {
  if (!address) return '-';
  const at = address.indexOf('@');
  if (at < 1) return `${address.slice(0, 2)}***`;
  return `${address.slice(0, Math.min(2, at))}***${address.slice(at)}`;
}

/** 아무것도 보내지 않는다. 상태는 skipped. 채널이 정해지기 전의 기본값. */
export class LogNotifier implements Notifier {
  readonly name = 'log';
  constructor(private readonly log: Log = () => {}) {}

  async send(message: NoticeMessage): Promise<DeliveryStatus> {
    this.log(`[notify:${message.kind}] skipped channel=${message.channel} to=${maskAddress(message.to)} subject=${message.subject}`);
    return 'skipped';
  }
}

export class WebhookNotifier implements Notifier {
  readonly name = 'webhook';
  constructor(
    private readonly url: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async send(message: NoticeMessage): Promise<DeliveryStatus> {
    if (message.kind === 'purge_soon' && !message.to) return 'skipped';
    try {
      const response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message.payload ?? {
          kind: message.kind,
          channel: message.channel,
          to: message.to,
          subject: message.subject,
          body: message.body,
          meta: message.meta ?? {},
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return response.ok ? 'sent' : 'failed';
    } catch {
      return 'failed';
    }
  }
}

export function createNotifier(webhookUrl: string, log?: Log): Notifier {
  return webhookUrl ? new WebhookNotifier(webhookUrl) : new LogNotifier(log);
}
