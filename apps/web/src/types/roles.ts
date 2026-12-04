export type UserRole =
  | 'fieldWorker'
  | 'coordination'
  | 'operationsDirector'
  | 'administration'
  | 'accountant'

export const roleOptions = [
  { id: 'fieldWorker', label: 'Trabajador de campo' },
  { id: 'coordination', label: 'Coordinación' },
  { id: 'operationsDirector', label: 'Dirección operativa' },
  { id: 'administration', label: 'Administración' },
  { id: 'accountant', label: 'Contador' },
] satisfies { id: UserRole; label: string }[]
