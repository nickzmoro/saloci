// Safari 16.4 and some versions at Next's browser baseline lack URL.canParse.
if (typeof URL.canParse !== 'function') {
  URL.canParse = (url, base) => {
    try {
      new URL(url, base)
      return true
    } catch {
      return false
    }
  }
}

export {}
