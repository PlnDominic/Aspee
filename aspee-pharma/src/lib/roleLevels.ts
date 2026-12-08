// Officer is a level on top of the existing role, not a new role string: every
// RLS policy, RPC and route guard keys off the role name, so an Officer keeps
// their department's role (e.g. 'Sales Manager') for access and only differs in
// role_level and the label shown in the UI.
export type RoleLevel = 'Manager' | 'Officer';

export const OFFICER_LABELS: Record<string, string> = {
    'Sales Manager': 'Sales Officer',
    'Store Manager': 'Stores Officer',
    'Purchasing Manager': 'Purchasing Officer',
    'Accountant': 'Accounts Officer',
    'Production Manager': 'Production Officer',
    'Quality Assurance': 'QA Officer',
    'HR Manager': 'HR Officer',
    'Internal Auditor': 'Audit Officer',
};

const BASE_ROLES = [
    'Super Admin',
    'Managing Director',
    'Sales Manager',
    'Store Manager',
    'Purchasing Manager',
    'Accountant',
    'Production Manager',
    'Van Sales Rep',
    'Quality Assurance',
    'HR Manager',
    'Internal Auditor',
];

export interface RoleOption {
    value: string;
    label: string;
    role: string;
    level: RoleLevel;
}

export const roleOptionValue = (role: string, level?: string | null) =>
    `${role}|${level === 'Officer' && OFFICER_LABELS[role] ? 'Officer' : 'Manager'}`;

export const ROLE_OPTIONS: RoleOption[] = BASE_ROLES.flatMap((role) => {
    const options: RoleOption[] = [{ value: roleOptionValue(role), label: role, role, level: 'Manager' }];
    if (OFFICER_LABELS[role]) {
        options.push({ value: roleOptionValue(role, 'Officer'), label: OFFICER_LABELS[role], role, level: 'Officer' });
    }
    return options;
});

export const roleDisplayName = (role?: string | null, level?: string | null) =>
    role && level === 'Officer' && OFFICER_LABELS[role] ? OFFICER_LABELS[role] : role || '';
