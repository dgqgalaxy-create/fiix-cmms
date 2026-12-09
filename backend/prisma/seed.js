const bcrypt = require('bcrypt');
const { Pool } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('@prisma/client');

const connectionString = `${process.env.DATABASE_URL}`;
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  // Solo en una instalación nueva (sin usuarios): nunca crea cuentas con contraseña conocida
  // en una base que ya está en uso (el arranque de Docker corre este seed cada vez).
  if ((await prisma.user.count()) > 0) {
    console.log('Seed omitido: la base ya tiene usuarios.');
    return;
  }

  const passwordHash = await bcrypt.hash('password123', 10);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@manvik.local' },
    update: {},
    create: {
      email: 'admin@manvik.local',
      name: 'Admin User',
      password_hash: passwordHash,
      role: 'ADMINISTRADOR',
      must_change_password: true,
    },
  });

  const gestionador = await prisma.user.upsert({
    where: { email: 'gestionador@manvik.local' },
    update: {},
    create: {
      email: 'gestionador@manvik.local',
      name: 'Gestionador User',
      password_hash: passwordHash,
      role: 'GESTIONADOR',
      must_change_password: true,
    },
  });

  const tecnico = await prisma.user.upsert({
    where: { email: 'tecnico@manvik.local' },
    update: {},
    create: {
      email: 'tecnico@manvik.local',
      name: 'Tecnico User',
      password_hash: passwordHash,
      role: 'TECNICO',
      must_change_password: true,
    },
  });

  console.log('Seed exitoso:', { admin, gestionador, tecnico });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
