/** Up to two initials for a player's avatar: "Jim B" gives "JB". */
export const initials = (name: string) =>
  name
    .split(' ')
    .map(part => [...part][0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()
