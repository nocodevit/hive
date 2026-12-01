// @vitest-environment jsdom
import React, { useRef } from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { ChatFind, findRanges } from '../ChatFind'

afterEach(cleanup)

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div>
      <ChatFind scrollRef={ref} version={1} onClose={onClose} />
      <div ref={ref}>
        <p>Deploy the build</p>
        <p>then deploy again, DEPLOY twice</p>
      </div>
    </div>
  )
}

describe('findRanges', () => {
  it('finds every case-insensitive hit in order', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>Deploy x</p><p>deploy y DEPLOY</p>'
    const r = findRanges(root, 'deploy')
    expect(r.map(x => x.toString())).toEqual(['Deploy', 'deploy', 'DEPLOY'])
  })
  it('returns nothing for a blank query', () => {
    const root = document.createElement('div')
    root.textContent = 'anything'
    expect(findRanges(root, '   ')).toEqual([])
  })
  it('skips text inside the find bar itself', () => {
    const root = document.createElement('div')
    root.innerHTML = '<div data-chat-find-skip>deploy</div><p>deploy</p>'
    expect(findRanges(root, 'deploy')).toHaveLength(1)
  })
})

describe('ChatFind', () => {
  it('counts matches and steps with Enter / Shift+Enter', async () => {
    vi.useFakeTimers()
    render(<Harness />)
    const input = screen.getByPlaceholderText('Find in chat')
    fireEvent.change(input, { target: { value: 'deploy' } })
    await act(async () => { vi.advanceTimersByTime(200) })
    expect(screen.getByText('1/3')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('2/3')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(screen.getByText('3/3')).toBeTruthy()
    vi.useRealTimers()
  })
  it('shows No match and closes on Esc', async () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    const input = screen.getByPlaceholderText('Find in chat')
    fireEvent.change(input, { target: { value: 'zzz' } })
    await act(async () => { vi.advanceTimersByTime(200) })
    expect(screen.getByText('No match')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    vi.useRealTimers()
  })
})
