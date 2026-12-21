export interface MovieComment {
  id: string
  content: string
  name: string
  avatar?: string
  score: number
  time: number
  likeCount: number
}

export interface MovieCommentPage {
  comments: MovieComment[]
  hasMore: boolean
}
