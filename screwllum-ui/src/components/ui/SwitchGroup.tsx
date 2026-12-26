import { useLayoutEffect, useRef, type ReactNode } from 'react'

// Measure within the scrolling group so wrapping, counts and different label widths are supported.
// CSS owns interpolation, including a change of target while the indicator is still moving.
export function SwitchGroup({
  children,
  className = 'under-tabs',
  label,
  as: Tag = 'div',
}: {
  children: ReactNode
  className?: string
  label?: string
  as?: 'nav' | 'div'
}) {
  const root = useRef<HTMLDivElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const group = root.current!
    const item = group.querySelector<HTMLElement>(
      ':scope > [aria-pressed="true"], :scope > [aria-current="page"]',
    )
    if (!item) {
      group.removeAttribute('data-marked')
      previous.current = null
      return
    }
    function measure() {
      if (!item || !item.offsetWidth) return
      const geometry = [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight]
      const signature = geometry.join(',')
      if (group.dataset.marked !== signature) {
        group.toggleAttribute('data-glide', !!previous.current?.isConnected && previous.current !== item)
        group.dataset.marked = signature
        const [x, y, w, h] = geometry
        group.style.setProperty('--mark-x', x + 'px')
        group.style.setProperty('--mark-y', y + 'px')
        group.style.setProperty('--mark-w', w + 'px')
        group.style.setProperty('--mark-h', h + 'px')
        // Reveal an active tab on a narrow layout without scrolling the page.
        if (group.scrollWidth > group.clientWidth && x < group.scrollLeft) group.scrollLeft = x
        else if (x + w > group.scrollLeft + group.clientWidth)
          group.scrollLeft = x + w - group.clientWidth
      }
      previous.current = item
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(group)
    for (const child of group.children) observer.observe(child)
    return () => observer.disconnect()
  }, [children])
  return (
    <Tag ref={root} className={className + ' switch-group'} aria-label={label}>
      {children}
    </Tag>
  )
}
