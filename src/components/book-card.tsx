'use client'

import { cn } from '@/lib/utils'
import type { Book } from '@/lib/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { BookOpen } from 'lucide-react'

type BookCardProps = {
  book: Book
  selected: boolean
  onSelect: (bookId: string) => void
}

export function BookCard({ book, selected, onSelect }: BookCardProps) {
  return (
    <button type="button" className="text-left" onClick={() => onSelect(book.id)}>
      <Card
        className={cn(
          'h-full rounded-2xl transition-all hover:-translate-y-1 hover:border-primary/60 hover:shadow-md',
          selected && 'border-primary bg-secondary/60 ring-2 ring-primary/20',
        )}
      >
        <CardHeader className="pb-3">
          <div className="mb-2 flex size-9 items-center justify-center rounded-xl bg-muted text-primary"><BookOpen className="size-4" /></div>
          <CardTitle className="text-base">{book.titulo}</CardTitle>
        </CardHeader>
        <CardContent>
          <Badge variant={book.indexado_em ? 'outline' : 'secondary'}>
            {book.indexado_em ? 'Indexado' : 'Pendente'}
          </Badge>
        </CardContent>
      </Card>
    </button>
  )
}
