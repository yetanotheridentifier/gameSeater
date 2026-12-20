import { IDENTITY_LIMITS } from '@gameseater/core'
import { useId, type ReactNode, type Ref } from 'react'

/** "Your name in the group": the display name field of Welcome (S1) and the rename sheet (S15). */
export default function NameField({
  value,
  onChange,
  placeholder,
  autoFocus,
  inputRef,
  children,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
  /** Shown under the field, such as the duplicate-name notice. */
  children?: ReactNode
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-callout font-semibold">
        Your name in the group
      </label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        maxLength={IDENTITY_LIMITS.displayNameMax}
        autoComplete="nickname"
        autoCapitalize="words"
        spellCheck={false}
        autoFocus={autoFocus}
        onChange={event => onChange(event.target.value)}
        className="h-13 rounded-md border border-control-border bg-surface px-4 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
      {children}
    </div>
  )
}
