import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from './config.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Geliştirme sağlayıcısı: e-postayı konsola yazar ve son mesajları bellekte
 * tutar. Yalnızca geliştirme/testte kullanılır; üretimde SMTP zorunludur.
 */
export class ConsoleEmailProvider implements EmailProvider {
  readonly outbox: EmailMessage[] = [];

  constructor(private readonly limit = 50) {}

  async send(message: EmailMessage): Promise<void> {
    this.outbox.push(message);
    if (this.outbox.length > this.limit) this.outbox.shift();
    // Geliştirme kolaylığı: bağlantı/token konsolda görünür. Üretimde çalışmaz.
    console.info(`[email:dev] to=${message.to} subject=${message.subject}\n${message.text}`);
  }
}

export interface SmtpOptions {
  host: string;
  port: number;
  secure: boolean;
  user?: string | null;
  password?: string | null;
  from: string;
}

export class SmtpEmailProvider implements EmailProvider {
  private readonly transporter: Transporter;

  constructor(private readonly options: SmtpOptions) {
    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      auth: options.user ? { user: options.user, pass: options.password ?? '' } : undefined,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.options.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}

export function createEmailProvider(config: AppConfig): EmailProvider {
  if (config.smtpHost) {
    return new SmtpEmailProvider({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      user: config.smtpUser,
      password: config.smtpPassword,
      from: config.emailFrom,
    });
  }
  return new ConsoleEmailProvider();
}
