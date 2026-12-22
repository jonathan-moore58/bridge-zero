import bnb from "./marks/bnb.svg";
import portaldot from "./marks/portaldot.png";
export function ChainMark({ mark }: { mark: "bnb" | "portaldot" }) {
  return (
    <span class="mark mark--logo" data-mark={mark} aria-hidden="true">
      <img class="mark__img" src={mark === "bnb" ? bnb : portaldot} alt="" draggable={false} />
    </span>
  );
}
