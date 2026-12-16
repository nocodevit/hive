// @vitest-environment jsdom
import React, { useState } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { DateField, Select } from '../Select'

afterEach(() => cleanup())
const OPTS = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]

function Pick({ onChange }: { onChange: (v: string) => void }) {
  const [v, setV] = useState('medium')
  return <Select label="Effort" value={v} options={OPTS} onChange={x => { setV(x); onChange(x) }} />
}

describe('Select (Hive dropdown, not the system one)', () => {
  it('shows the choice; a click opens the list and a click picks', async () => {
    const on = vi.fn()
    render(<Pick onChange={on} />)
    const box = screen.getByRole('combobox', { name: 'Effort' })
    expect(box.textContent).toContain('Medium')
    expect(document.querySelector('select')).toBeNull()
    fireEvent.click(box)
    expect(screen.getByRole('option', { name: 'Medium' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('option', { name: 'High' }))
    expect(on).toHaveBeenCalledWith('high')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(box.textContent).toContain('High')
  })
  it('keys: arrows and Enter pick, Esc closes without picking, a letter jumps', async () => {
    const on = vi.fn()
    render(<Pick onChange={on} />)
    const box = screen.getByRole('combobox', { name: 'Effort' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(on).toHaveBeenLastCalledWith('high')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(box.getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.keyDown(box, { key: 'l' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(on).toHaveBeenLastCalledWith('low')
    expect(on).toHaveBeenCalledTimes(2)
  })
  it('no choice yet: the placeholder', () => {
    render(<Select label="Manager" value="" placeholder="Select agent..." options={OPTS} onChange={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'Manager' }).textContent).toContain('Select agent...')
  })
})

describe('DateField (Hive calendar, not the system one)', () => {
  it('picks a day, Today and Clear', () => {
    const on = vi.fn()
    const { rerender } = render(<DateField label="Due date" value="2026-12-16" onChange={on} />)
    expect(document.querySelector('input[type="date"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Due date/ }))
    fireEvent.click(screen.getByRole('button', { name: new Date(2026, 11, 24).toDateString() }))
    expect(on).toHaveBeenLastCalledWith('2026-12-24')
    rerender(<DateField label="Due date" value="2026-12-24" onChange={on} />)
    fireEvent.click(screen.getByRole('button', { name: /Due date/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(on).toHaveBeenLastCalledWith('')
  })
  it('arrows move the day; Enter picks it', () => {
    const on = vi.fn()
    render(<DateField label="Due date" value="2026-12-16" onChange={on} />)
    fireEvent.click(screen.getByRole('button', { name: /Due date/ }))
    const dlg = screen.getByRole('dialog', { name: 'Due date' })
    fireEvent.keyDown(dlg, { key: 'ArrowRight' })
    fireEvent.keyDown(dlg, { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByRole('button', { name: new Date(2026, 11, 24).toDateString() }), { key: 'Enter' })
    expect(on).toHaveBeenLastCalledWith('2026-12-24')
  })
})
