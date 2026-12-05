import { MessageCircle } from 'lucide-react';
import { whatsAppHref } from '../lib/whatsapp';

export function WhatsAppLink({ phone, message, className = '' }: {
  phone: string | null | undefined;
  message?: string;
  className?: string;
}) {
  const href = whatsAppHref(phone, message);
  if (!href) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center gap-2 text-brand-700 underline ${className}`}>
    <MessageCircle aria-hidden="true" className="h-4 w-4" />
    Chat on WhatsApp
  </a>;
}
