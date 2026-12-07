import { get, run } from '../../database/index.js';
import { tid } from '../../tenant.js';
import type { Customer } from '../../types.js';

/** Creates or refreshes the customer for a WhatsApp number (name from their WhatsApp profile). */
export function upsertCustomer(phone: string, whatsappName = ''): Customer {
  const now = Date.now();
  run(
    `INSERT INTO customers (tenant_id, phone, whatsapp_name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, phone) DO UPDATE SET last_seen_at = excluded.last_seen_at,
       whatsapp_name = CASE WHEN excluded.whatsapp_name <> '' THEN excluded.whatsapp_name ELSE customers.whatsapp_name END`,
    tid(),
    phone,
    whatsappName.trim().slice(0, 60),
    now,
    now,
  );
  return getCustomerByPhone(phone)!;
}

export const getCustomer = (id: number) => get<Customer>('SELECT * FROM customers WHERE tenant_id = ? AND id = ?', tid(), id);
export const getCustomerByPhone = (phone: string) => get<Customer>('SELECT * FROM customers WHERE tenant_id = ? AND phone = ?', tid(), phone);

/** Customer for an owner-entered booking; keeps an existing name unless none is set. */
export function customerForManualBooking(phone: string, name: string): Customer {
  const c = upsertCustomer(phone);
  if (!c.name && name) setCustomerName(c.id, name);
  return getCustomer(c.id)!;
}

export function setCustomerName(id: number, name: string) {
  run('UPDATE customers SET name = ? WHERE tenant_id = ? AND id = ?', name.trim().slice(0, 60), tid(), id);
}

/** Best name we have for a customer, or '' if unknown. */
export const displayName = (c: Pick<Customer, 'name' | 'whatsapp_name'>) => (c.name || c.whatsapp_name).trim();
