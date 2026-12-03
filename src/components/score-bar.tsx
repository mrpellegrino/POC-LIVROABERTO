import { Progress } from '@/components/ui/progress'

type ScoreBarProps = {
  label: string
  score: number
  peso: number
}

export function ScoreBar({ label, score, peso }: ScoreBarProps) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="font-medium">
          {score.toFixed(1)}/10 <span className="text-muted-foreground">({peso}%)</span>
        </span>
      </div>
      <Progress value={(score / 10) * 100} className="h-2" />
    </div>
  )
}
