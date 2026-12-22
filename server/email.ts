import nodemailer, { type Transporter } from 'nodemailer';
import { IS_SMTP_CONFIGURED, SMTP_CONFIG } from './config.ts';

export type OtpPurpose = 'register_verify' | 'login_2fa' | 'password_reset';

const PURPOSE_LABELS: Record<OtpPurpose, string> = {
  register_verify: 'Account Verification',
  login_2fa: '2-Step Sign-In Verification',
  password_reset: 'Password Reset Verification',
};

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!IS_SMTP_CONFIGURED) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: SMTP_CONFIG.host,
      port: SMTP_CONFIG.port,
      secure: SMTP_CONFIG.secure,
      auth: {
        user: SMTP_CONFIG.user,
        pass: SMTP_CONFIG.pass,
      },
    });
  }
  return cachedTransporter;
}

export interface SendOtpResult {
  deliveredVia: 'smtp' | 'console';
  devPreviewCode?: string;
}

export async function sendOtpEmail(
  email: string,
  username: string,
  code: string,
  purpose: OtpPurpose
): Promise<SendOtpResult> {
  const label = PURPOSE_LABELS[purpose];
  const transporter = getTransporter();

  if (transporter) {
    try {
      await transporter.sendMail({
        from: SMTP_CONFIG.from,
        to: email,
        subject: `Nanogram — Your ${label} Code`,
        text: `Hi @${username},\n\nYour Nanogram 6-digit code for ${label} is: ${code}\n\nThis code expires in 10 minutes and can only be used once. If you did not request this, you can safely ignore this email.`,
      });
      return { deliveredVia: 'smtp' };
    } catch (err) {
      console.error('[Nanogram Email] SMTP send failed, falling back to console mode:', (err as Error).message);
    }
  }

  console.log('\n======================================================');
  console.log(`[Nanogram OTP · Console Mode] ${label}`);
  console.log(`Recipient : ${email} (@${username})`);
  console.log(`Code      : ${code}`);
  console.log(`Expires   : 10 minutes (single-use)`);
  console.log('======================================================\n');

  const showPreviewCode = process.env.DISABLE_DEV_OTP_PREVIEW !== 'true';
  return {
    deliveredVia: 'console',
    devPreviewCode: showPreviewCode ? code : undefined,
  };
}
