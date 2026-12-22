export type StateMachineState = string;

export type StateMachineEvent = string;

export interface StateTransition<S extends StateMachineState = StateMachineState, E extends StateMachineEvent = StateMachineEvent> {
  from: S | '*'; // '*' matches any state
  event: E;
  to: S;
}

export interface StateMachineDefinition<S extends StateMachineState = StateMachineState, E extends StateMachineEvent = StateMachineEvent> {
  initialState: S;
  states: readonly S[];
  transitions: readonly StateTransition<S, E>[];
}

export interface StateChange<S extends StateMachineState = StateMachineState, E extends StateMachineEvent = StateMachineEvent> {
  from: S;
  event: E;
  to: S;
}

export type StateChangeListener<S extends StateMachineState = StateMachineState, E extends StateMachineEvent = StateMachineEvent> = (change: StateChange<S, E>) => void;

export class StateMachine<S extends StateMachineState = StateMachineState, E extends StateMachineEvent = StateMachineEvent> {
  private currentState: S;
  private readonly definition: StateMachineDefinition<S, E>;
  private readonly listeners = new Set<StateChangeListener<S, E>>();

  constructor(definition: StateMachineDefinition<S, E>) {
    if (!definition.states.includes(definition.initialState)) {
      throw new Error(`Initial state "${definition.initialState}" is not part of the defined states`);
    }
    this.definition = definition;
    this.currentState = definition.initialState;
  }

  get state(): S {
    return this.currentState;
  }

  get states(): readonly S[] {
    return this.definition.states;
  }

  can(event: E): boolean {
    return this.findTransition(event) !== undefined;
  }

  send(event: E): S {
    const transition = this.findTransition(event);
    if (!transition) {
      throw new Error(`No transition for event "${event}" from state "${this.currentState}"`);
    }
    const from = this.currentState;
    this.currentState = transition.to;
    const change: StateChange<S, E> = { from, event, to: transition.to };
    for (const listener of this.listeners) {
      listener(change);
    }
    return this.currentState;
  }

  onChange(listener: StateChangeListener<S, E>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private findTransition(event: E): StateTransition<S, E> | undefined {
    return this.definition.transitions.find(
      (t) => t.event === event && (t.from === this.currentState || t.from === '*')
    );
  }
}
