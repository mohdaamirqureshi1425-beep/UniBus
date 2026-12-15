import nodemailer from 'nodemailer';

export interface EmailDeliveryResult {
  sent: boolean;
  mode: 'brevo' | 'resend' | 'smtp' | 'dev_preview';
  to: string;
  error?: string;
}

function createSmtpTransporter() {
  const smtpUrl = process.env.SMTP_URL?.trim();
  if (smtpUrl) {
    return nodemailer.createTransport(smtpUrl);
  }

  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailAppPassword = process.env.GMAIL_APP_PASSWORD?.trim();
  if (gmailUser && gmailAppPassword) {
    return nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: { user: gmailUser, pass: gmailAppPassword },
    });
  }

  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();

  if (!host || !user || !pass) {
    return null;
  }

  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: { user, pass },
  });
}

async function sendViaBrevo(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDeliveryResult> {
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': params.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'UniBus', email: params.from },
        to: [{ email: params.to }],
        subject: params.subject,
        textContent: params.text,
        htmlContent: params.html,
      }),
    });

    if (!res.ok) {
      const bodyText = await res.text();
      console.error(`[UniBus Email Error] Brevo API ${res.status}:`, bodyText);
      return {
        sent: false,
        mode: 'dev_preview',
        to: params.to,
        error: `Brevo API error (${res.status}): ${bodyText}`,
      };
    }

    return {
      sent: true,
      mode: 'brevo',
      to: params.to,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Brevo request failed';
    console.error(`[UniBus Email Error] Brevo request failed for ${params.to}:`, err);
    return {
      sent: false,
      mode: 'dev_preview',
      to: params.to,
      error: msg,
    };
  }
}

async function sendViaResend(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDeliveryResult> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `UniBus <${params.from}>`,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });

    if (!res.ok) {
      const bodyText = await res.text();
      console.error(`[UniBus Email Error] Resend API ${res.status}:`, bodyText);
      return {
        sent: false,
        mode: 'dev_preview',
        to: params.to,
        error: `Resend API error (${res.status}): ${bodyText}`,
      };
    }

    return {
      sent: true,
      mode: 'resend',
      to: params.to,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Resend request failed';
    console.error(`[UniBus Email Error] Resend request failed for ${params.to}:`, err);
    return {
      sent: false,
      mode: 'dev_preview',
      to: params.to,
      error: msg,
    };
  }
}

async function sendEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDeliveryResult> {
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from =
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    process.env.GMAIL_USER?.trim() ||
    (resendKey ? 'onboarding@resend.dev' : 'no-reply@unibus.app');

  if (brevoKey) {
    return sendViaBrevo({
      apiKey: brevoKey,
      from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
  }

  if (resendKey) {
    return sendViaResend({
      apiKey: resendKey,
      from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
  }

  const transporter = createSmtpTransporter();
  if (!transporter) {
    const configMsg =
      'Email provider not configured. Set RESEND_API_KEY, GMAIL_USER + GMAIL_APP_PASSWORD, or SMTP_HOST + SMTP_USER + SMTP_PASS.';
    console.warn(
      `[UniBus Email Preview] ${configMsg} Target=${params.to} Subject="${params.subject}"\n${params.text}`
    );
    return {
      sent: false,
      mode: 'dev_preview',
      to: params.to,
      error: configMsg,
    };
  }

  try {
    await transporter.sendMail({
      from: `UniBus <${from}>`,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    return {
      sent: true,
      mode: 'smtp',
      to: params.to,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.error(`[UniBus Email Error] Failed to send email to ${params.to}:`, err);
    return {
      sent: false,
      mode: 'dev_preview',
      to: params.to,
      error: msg,
    };
  }
}

export async function sendStudentApprovalEmail(params: {
  to: string;
  fullName: string;
  enrolmentNo: string;
  temporaryPassword: string;
  collegeName?: string;
}): Promise<EmailDeliveryResult> {
  const appUrl = process.env.APP_URL?.trim() || 'http://localhost:3000';
  const subject = 'UniBus Account Approved — Your Login ID & Temporary Password';

  const text = [
    `Hello ${params.fullName},`,
    '',
    `Your UniBus student registration${params.collegeName ? ` for ${params.collegeName}` : ''} has been approved after fee verification.`,
    '',
    `Login ID (Enrolment No.): ${params.enrolmentNo}`,
    `Temporary Password: ${params.temporaryPassword}`,
    '',
    `Please sign in at ${appUrl} using your Enrolment No. and temporary password. You will be required to set a new permanent password on your first login.`,
    '',
    'Regards,',
    'UniBus Transport Administration',
  ].join('\n');

  const html = `
    <div style="font-family: sans-serif; line-height: 1.5; color: #0f172a; max-width: 560px;">
      <h2 style="color: #0f766e; margin-bottom: 12px;">UniBus Account Approved</h2>
      <p>Hello <strong>${params.fullName}</strong>,</p>
      <p>Your UniBus student registration${params.collegeName ? ` for <strong>${params.collegeName}</strong>` : ''} has been approved after fee verification.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
        <p style="margin: 4px 0;"><strong>Login ID (Enrolment No.):</strong> <code style="font-size: 14px;">${params.enrolmentNo}</code></p>
        <p style="margin: 4px 0;"><strong>Temporary Password:</strong> <code style="font-size: 14px;">${params.temporaryPassword}</code></p>
      </div>
      <p>Sign in at <a href="${appUrl}">${appUrl}</a> using your Enrolment No. and temporary password. You will be required to reset your password on your first login.</p>
      <p style="color: #64748b; font-size: 13px;">Regards,<br/>UniBus Transport Administration</p>
    </div>
  `;

  return sendEmail({ to: params.to, subject, text, html });
}

export async function sendPasswordResetCodeEmail(params: {
  to: string;
  fullName: string;
  enrolmentNo?: string | null;
  code: string;
}): Promise<EmailDeliveryResult> {
  const subject = 'UniBus Password Reset Verification Code';

  const text = [
    `Hello ${params.fullName},`,
    '',
    `We received a request to reset the password for your UniBus account${params.enrolmentNo ? ` (ID: ${params.enrolmentNo})` : ''}.`,
    '',
    `Your 6-digit verification code is: ${params.code}`,
    '',
    'This code expires in 15 minutes. If you did not request a password reset, you can safely ignore this email.',
    '',
    'Regards,',
    'UniBus Transport Administration',
  ].join('\n');

  const html = `
    <div style="font-family: sans-serif; line-height: 1.5; color: #0f172a; max-width: 560px;">
      <h2 style="color: #0f766e; margin-bottom: 12px;">UniBus Password Reset</h2>
      <p>Hello <strong>${params.fullName}</strong>,</p>
      <p>We received a request to reset the password for your UniBus account${params.enrolmentNo ? ` (ID: <strong>${params.enrolmentNo}</strong>)` : ''}.</p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 16px 0; text-align: center;">
        <span style="font-size: 24px; font-weight: bold; letter-spacing: 4px; font-family: monospace;">${params.code}</span>
      </div>
      <p>This verification code expires in <strong>15 minutes</strong>. If you did not request a password reset, you can safely ignore this email.</p>
      <p style="color: #64748b; font-size: 13px;">Regards,<br/>UniBus Transport Administration</p>
    </div>
  `;

  return sendEmail({ to: params.to, subject, text, html });
}
