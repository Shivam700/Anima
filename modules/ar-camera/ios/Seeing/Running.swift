import QuartzCore

// Whether a look is still running. One that doesn't come back is given up, so that a look that hangs never stops
// all the ones after it: whoever starts the next one does so on a new queue with a new request, because the old
// ones may be stuck. Main thread only.
struct Running {
  enum Turn {
    case wait
    case go(Int)  // the number of the look, for `ended`
    case afresh(Int)  // the same, the last one having been given up
  }
  // The first look loads Vision's model, which can take seconds.
  private static let first: TimeInterval = 8, usual: TimeInterval = 1.2
  private var since: TimeInterval?, number = 0
  private var patience = Running.first
  private(set) var givenUp = 0
  var isBusy: Bool { since.map { CACurrentMediaTime() - $0 < patience } ?? false }

  mutating func start() -> Turn {
    guard !isBusy else { return .wait }
    let stuck = since != nil
    since = CACurrentMediaTime()
    number += 1
    guard stuck else { return .go(number) }
    givenUp += 1
    // Each leaves a thread behind: longer and longer between them.
    patience = min(60, patience * 2)
    return .afresh(number)
  }

  // False when it had been given up: what it found is old.
  mutating func ended(_ look: Int) -> Bool {
    guard look == number else { return false }
    since = nil
    patience = Self.usual
    return true
  }
}
