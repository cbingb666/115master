type DefineProps<T> = {
  onClickCapture?: (event: MouseEvent) => void
} & T
