/**
 * Accounts and values the tests rely on. All of it is invented, and exists
 * only in the local test database: the accounts are created by
 * global-setup.ts, the promo code and delivery cycles by supabase/seed.sql.
 */

export const PASSWORD = 'Test-Parola-2026!';

export interface TestAccount {
  email: string;
  fullName: string;
  /** Saved in the profile, as if the customer had added it under "Редактиране". */
  phone?: string;
  staffRole?: 'super_admin';
}

export const customer: TestAccount = {
  email: 'maria.testova@fitflow.test',
  fullName: 'Мария Тестова',
  phone: '0888111222',
};

export const otherCustomer: TestAccount = {
  email: 'elena.probna@fitflow.test',
  fullName: 'Елена Пробна',
  phone: '0888333444',
};

/** A customer straight after registration: the register form does not ask for a phone. */
export const customerWithoutPhone: TestAccount = {
  email: 'bez.telefon@fitflow.test',
  fullName: 'Ива Безтелефонова',
};

export const staff: TestAccount = {
  email: 'admin@fitflow.test',
  fullName: 'Админ Тестов',
  staffRole: 'super_admin',
};

export const accounts = [customer, otherCustomer, customerWithoutPhone, staff];

export const promo = {
  code: 'TEST10',
  discountPercent: 10,
};
