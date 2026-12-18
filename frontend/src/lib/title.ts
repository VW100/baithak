import { useEffect } from 'react'

/** The browser tab (and a shared link's preview) says where you are. */
export function useTitle(title: string) {
  useEffect(() => { document.title = title }, [title])
}
