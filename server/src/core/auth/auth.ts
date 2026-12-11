/**
 * Factory di Better Auth e tipi condivisi.
 *
 * L'istanza `auth` non è più creata all'import: la possiede il composition root
 * (`createCore`) e la espone come `core.auth`. Questo modulo resta un punto di import
 * stabile (`SessionUser`, `createAuth`) senza effetti collaterali.
 */
export {
  createAuth,
  createRequireAuth,
  type AuthInstance,
  type CreateAuthOptions,
  type CreateRequireAuthOptions,
  type SessionUser,
} from "./createAuth";
