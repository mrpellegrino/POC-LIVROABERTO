'use server'

import { sql } from '@/lib/db'

export async function getBooks() {
  const books = await sql`SELECT id, titulo, storage_path, indexado_em FROM books ORDER BY titulo`
  return books
}

export async function createSession(alunoNome: string, bookId: string) {
  try {
    const sessions = await sql`
      INSERT INTO sessions (aluno_nome, book_id)
      VALUES (${alunoNome}, ${bookId})
      RETURNING id
    `
    return { data: sessions[0], error: null }
  } catch (error: any) {
    return { data: null, error: error.message }
  }
}

export async function getRubrica() {
  const rubrica = await sql`SELECT * FROM rubrica_criterios ORDER BY ordem`
  return rubrica
}

export async function getDiagnosticos() {
  const diagnosticos = await sql`
    SELECT d.*, 
           row_to_json(s) as sessions
    FROM diagnosticos d
    JOIN (
      SELECT s.id, s.aluno_nome, row_to_json(b) as books
      FROM sessions s
      JOIN (SELECT id, titulo FROM books) b ON s.book_id = b.id
    ) s ON d.session_id = s.id
    ORDER BY d.created_at DESC
  `
  return diagnosticos
}

export async function updateRubricaPeso(id: string, peso: number) {
  try {
    await sql`UPDATE rubrica_criterios SET peso = ${peso} WHERE id = ${id}`
    return { success: true }
  } catch (error: any) {
    return { error: error.message }
  }
}
