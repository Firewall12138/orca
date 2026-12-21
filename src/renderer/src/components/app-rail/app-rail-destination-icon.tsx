import type React from 'react'
import { Blocks, BookOpen, CalendarClock, Files, List, Smartphone } from 'lucide-react'
import type { AppRailDestinationId } from './app-rail-destinations'
export const appRailDestinationIcon = (
  id: AppRailDestinationId,
  size: number,
  strokeWidth?: number,
  className?: string
): React.ReactNode => {
  const props = { size, strokeWidth, className, 'aria-hidden': true }
  switch (id) {
    case 'tasks':
      return <List {...props} />
    case 'automations':
      return <CalendarClock {...props} />
    case 'artifacts':
      return <Files {...props} />
    case 'skills':
      return <BookOpen {...props} />
    case 'plugins':
      return <Blocks {...props} />
    case 'mobile':
      return <Smartphone {...props} />
  }
}
