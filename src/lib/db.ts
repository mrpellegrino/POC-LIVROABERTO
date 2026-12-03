import postgres from 'postgres'

const connectionString = process.env.DATABASE_URL ?? 'postgresql://postgres:postgrespassword@127.0.0.1:5434/livroaberto'

// Global is used here to maintain a cached connection across hot reloads in development
declare global {
  // eslint-disable-next-line no-var
  var __livroAbertoSql__: postgres.Sql<{}> | undefined
}

export const sql = globalThis.__livroAbertoSql__ ?? postgres(connectionString, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10
})

if (process.env.NODE_ENV !== 'production') {
  globalThis.__livroAbertoSql__ = sql
}
