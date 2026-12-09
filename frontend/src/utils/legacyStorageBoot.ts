// Se importa PRIMERO en main.tsx: migra las preferencias del nombre interno anterior antes
// de que cualquier otro módulo lea localStorage/sessionStorage al cargarse.
import { migrateLegacyWebStorage } from './legacyStorage';

migrateLegacyWebStorage();
