import { useEffect, useRef, useState } from 'preact/hooks'
import { errorText } from '../src/state/mail.ts'
import { Dialog } from './dialogs.tsx'
import { useApp } from './hooks.ts'

export function useSource() {
  const { model } = useApp()
  const [source, setSource] = useState<string | null>(null)
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [],
  )

  const showSource = async (blobId: string, name: string): Promise<void> => {
    const current = ++request.current
    setSource('Loading…')
    try {
      const blob = await model.client.download(blobId, name, 'message/rfc822')
      const text = await blob.text()
      if (request.current === current) setSource(text)
    } catch (err) {
      if (request.current === current) {
        setSource(null)
        model.notify(errorText(err), true)
      }
    }
  }
  const closeSource = (): void => {
    request.current++
    setSource(null)
  }
  const sourceDialog =
    source !== null ? (
      <Dialog title="Message source" onClose={closeSource} wide>
        <pre class="source-view">{source}</pre>
        <button type="button" class="link" onClick={closeSource}>
          Close
        </button>
      </Dialog>
    ) : null
  return { showSource, sourceDialog }
}
