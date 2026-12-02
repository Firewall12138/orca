export class DampedSpring {
  value: number
  target: number
  velocity = 0

  constructor(
    initial: number,
    private readonly response: number,
    private readonly damping: number
  ) {
    this.value = initial
    this.target = initial
  }

  tick(dt: number): void {
    const stiffness = Math.min((2 * Math.PI) ** 2 / this.response ** 2, 1 / (2 * dt * dt))
    const dampingCoeff = 2 * Math.sqrt(stiffness) * this.damping
    const acc = stiffness * (this.target - this.value) - dampingCoeff * this.velocity
    this.velocity += acc * dt
    this.value += this.velocity * dt
    if (Math.abs(this.target - this.value) < 0.15 && Math.abs(this.velocity) < 0.2) {
      this.value = this.target
      this.velocity = 0
    }
  }

  settled(): boolean {
    return this.value === this.target && this.velocity === 0
  }
}
