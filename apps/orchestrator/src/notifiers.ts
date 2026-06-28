import type { AlertEvent, NotifierPort } from './ports.js';
import type { NodemailerTransport } from './adapters.js';

/**
 * Phase B (4) — failure-alert notifiers. EmailNotifier reuses the same SMTP transport as the
 * customer-facing SmtpEmailAdapter; TelegramNotifier posts to the Bot API. Both render the SAME
 * PII-free plain-text body from the AlertEvent (never the customer's details).
 */

/** PII-free alert body. Only the order number + derived status/step/reason ever appear. */
export function alertText(e: AlertEvent): string {
  const lines = [`Η παραγγελία #${e.orderNumber} χρειάζεται προσοχή.`, `Κατάσταση: ${e.status}`];
  if (e.step) lines.push(`Βήμα: ${e.step}`);
  if (e.reason) lines.push(`Αιτία: ${e.reason}`);
  return lines.join('\n');
}

/** Alert subject (Greek). The order number is not PII. */
export function alertSubject(e: AlertEvent): string {
  return `Rigo: παραγγελία #${e.orderNumber} χρειάζεται προσοχή`;
}

export class EmailNotifier implements NotifierPort {
  constructor(
    private readonly transport: NodemailerTransport,
    private readonly from: string,
    private readonly to: string,
  ) {}
  async notify(e: AlertEvent): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: this.to,
      subject: alertSubject(e),
      text: alertText(e),
    });
  }
}

export class TelegramNotifier implements NotifierPort {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}
  async notify(e: AlertEvent): Promise<void> {
    const res = await this.fetchImpl(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: this.chatId, text: alertText(e), disable_web_page_preview: true }),
    });
    if (!res.ok) throw new Error(`telegram sendMessage failed: ${res.status}`);
  }
}
