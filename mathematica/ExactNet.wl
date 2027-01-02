(* ::Package:: *)

(* Exact coordinates of a PolyLab net, written as an MX file with {v, f}: vertices and 1-based polygons.

   The app works with ordinary numbers and only describes what it drew: which exact polygon every face is,
   which edges are joined and by which angle. Here
     1. the polygons are evaluated with many digits,
     2. fold angles that follow from vertices meeting in 3D are refined to the same precision (Newton),
     3. every coordinate is written in the number field of the shape by integer relations (LLL) that hold to all digits.
   Every result is compared with the numbers of step 2 before it is saved. *)

(* ---------------- Parameters ---------------- *)

$digits = 220;                (* working precision *)
$checkDigits = $digits - 40;  (* a relation or a closed vertex must hold to this many digits *)
$meetTolerances = {2.*^-3, 1.*^-7}; (* corners this close (edge = 1) are taken to meet, tried in turn *)
$matchTolerance = 1.*^-5;     (* between the drawn polygon and its exact definition *)
$sameCorner = 3.*^-4;         (* corners this close are one when duplicates are removed *)
$sameAngle = 1.*^-7;          (* fold angles (radians) this close share one unknown *)
$copiedAngle = 1.*^-12;       (* fold angles (radians) this close in different bodies are copies of one number *)
$maxUnknowns = 150;
$maxRelation = 19;            (* largest integer relation tried *)
$approximateDigits = 30;      (* precision of coordinates that have no exact form *)
$formulaTime = 120;           (* seconds for the formulas of one body *)
$shortEnough = 4;             (* no other axes are tried once a coordinate has fewer symbols than this *)
$maxAxes = 8;                 (* sets of directions searched for axes of symmetry *)
$axesTime = 10;               (* and for trying other axes after the first ones *)
$eachTime = 60;               (* seconds for coordinates one by one, when no common field holds all of them *)
$oneTime = 4;                 (* and for each way of writing a single one of them *)
$maxBasis = 48;               (* numbers in a basis of cosines *)
$maxTurns = 6;                (* given angles whose cosine and sine are tried as basis numbers *)

Off[General::munfl];

progress[text_] := WriteString[$Output, "PROGRESS ", text, "\n"];

(* ---------------- Exact values from the app ---------------- *)

$allowed = {Plus, Times, Power, Rational, Integer, Real, Complex, Sqrt, Surd, CubeRoot, Subtract, Divide, Minus, Exp, Log, Abs, Max, Min, Floor, Ceiling, Round,
	Sin, Cos, Tan, Cot, Sec, Csc, ArcSin, ArcCos, ArcTan, ArcCot, ArcSec, ArcCsc, Pi, E, Degree, GoldenRatio, GoldenAngle,
	Root, AlgebraicNumber, Function, Slot, List, HoldComplete};

(* A saved net may come from anybody, so only mathematics is evaluated. *)
exactFromText[text_String] := Module[{held = Quiet@Check[ToExpression[text, InputForm, HoldComplete], $Failed], symbols, value},
	If[! MatchQ[held, HoldComplete[_]], Return[$Failed]];
	symbols = Cases[held, s_Symbol :> HoldComplete[s], {0, Infinity}, Heads -> True];
	If[! SubsetQ[HoldComplete /@ $allowed, symbols], Return[$Failed]];
	value = Quiet@Check[ReleaseHold[held], $Failed];
	value = value /. x_Real :> decimalToRational[x];
	If[NumericQ[value] && FreeQ[N[value], Complex], value, $Failed]];

decimalToRational[x_Real] := Rationalize[x, 0];

heightDigits[c_List] := Total[Log10[1. + Abs[c]]];

(* The simple exact number behind an ordinary one: p/q, or a root of a short polynomial. *)
recognize[x_?NumericQ, tolerance_: 1.*^-12, maxDegree_: 4] := Module[{r, rows, c, root, y = SetPrecision[N[x], $digits], t, digits = Floor[-Log10[tolerance]]},
	If[Abs[y] < tolerance, Return[0]];
	r = Rationalize[N[x], 10. tolerance Max[1, Abs[x]]];
	If[IntegerQ[r] || (Head[r] === Rational && Denominator[r] <= 1000 && Log10[N[Abs[Numerator[r]] Denominator[r]]] < digits - 5), Return[r]];
	Do[
		c = First@LatticeReduce[Transpose@Append[IdentityMatrix[d + 1], Round[10^digits Table[y^k, {k, 0, d}]]]];
		If[Abs[Last[c]] < 50 && heightDigits[Most[c]] < digits - 5,
			root = Quiet@Select[t /. {ToRules[Roots[Most[c] . t^Range[0, d] == 0, t, Cubics -> False, Quartics -> False]]}, Abs[N[# - y]] < 100 tolerance &];
			If[root =!= {}, Return[simplifyNumber[First[root]], Module]]],
		{d, 2, maxDegree}];
	$Failed];

simplifyNumber[x_] := Module[{r = Quiet@ToRadicals[RootReduce[x]]}, If[FreeQ[r, Complex | I] && LeafCount[r] < 150, r, x]];

(* A string is an exact expression. A plain number was typed or calculated: few digits are meant literally, many come from a formula. *)
exactValue[text_String] := exactFromText[text];
exactValue[x_?NumericQ] := With[{r = Rationalize[N[x], 1.*^-15 Max[1, Abs[N[x]]]]},
	If[IntegerQ[r] || (Head[r] === Rational && Denominator[r] <= 10^6 && MemberQ[Join[Table[10^k, {k, 0, 6}], Range[1000]], 0 | _?(Mod[#, Denominator[r]] == 0 &)]), r, recognize[x]]];
exactValue[_] := $Failed;

hp[x_] := N[x, $digits];

(* ---------------- Polygons ---------------- *)

regular[n_] := Table[{Cos[2 Pi k/n], Sin[2 Pi k/n]}, {k, 0, n - 1}]/(2 Sin[Pi/n]);
fromSides[a_, b_, c_] := With[{x = (b^2 + c^2 - a^2)/(2 c)}, {{0, 0}, {c, 0}, {x, -Sqrt[b^2 - x^2]}}];
fromCosines[cosines_] := fromSides @@ Sqrt[1 - cosines^2];
kite[a_, b_, angle_] := With[{w = a Sin[angle/2], h = a Cos[angle/2]}, {{0, -h}, {w, 0}, {0, Sqrt[b^2 - w^2]}, {-w, 0}}];
trapezoid[top_, bottom_, height_, offset_] := {{0, 0}, {bottom, 0}, {offset + top, -height}, {offset, -height}};
parallelogram[base_, side_, angle_] := {{0, 0}, {base, 0}, {base + side Cos[angle], -side Sin[angle]}, {side Cos[angle], -side Sin[angle]}};
house[base_, shoulder_, wall_, roof_] := {{-base/2, 0}, {base/2, 0}, {shoulder/2, -wall}, {0, -wall - roof}, {-shoulder/2, -wall}};
turtle[sides_, angles_] := Module[{heading = 0, point = {0, 0}},
	Prepend[Table[point += hp[sides[[k]]] {Cos[heading], Sin[heading]}; heading += hp[Pi - angles[[k + 1]]]; point, {k, Length[sides] - 1}], {0, 0}]];

tribonacci = (1 + (19 - 3 Sqrt[33])^(1/3) + (19 + 3 Sqrt[33])^(1/3))/3;
(* The real root of x^3 - 2 x == GoldenRatio, behind the snub dodecahedron and its dual. *)
snubXi = With[{g = (1 + Sqrt[5])/2}, (g/2 + Sqrt[g - 5/27]/2)^(1/3) + (g/2 - Sqrt[g - 5/27]/2)^(1/3)];
dualXi = With[{g = (1 + Sqrt[5])/2, x = snubXi}, g/x];

preset = With[{s = Sqrt[2], g = (1 + Sqrt[5])/2}, <|
	"triangle" :> regular[3], "square" :> regular[4], "pentagon" :> regular[5], "hexagon" :> regular[6],
	"rhombus" :> parallelogram[1, 1, ArcCos[1/Sqrt[5]]],
	"triakis-tetrahedron" :> fromSides[3/5, 3/5, 1],
	"tetrakis-hexahedron" :> fromSides[3/4, 3/4, 1],
	"triakis-octahedron" :> fromSides[1, 2 - Sqrt[2], 2 - Sqrt[2]],
	"disdyakis-dodecahedron" :> fromSides[1, (3 + 6 Sqrt[2])/14, (10 - Sqrt[2])/14],
	"disdyakis-triacontahedron" :> fromSides[1, (12 + 3 Sqrt[5])/22, (35 - 5 Sqrt[5])/44],
	"rhombic-dodecahedron" :> parallelogram[1, 1, ArcCos[1/3]],
	"rhombic-triacontahedron" :> parallelogram[1, 1, ArcCos[1/Sqrt[5]]],
	"triakis-icosahedron" :> fromSides[1, (15 - Sqrt[5])/22, (15 - Sqrt[5])/22],
	"pentakis-dodecahedron" :> fromSides[1, (27 + 3 Sqrt[5])/38, (27 + 3 Sqrt[5])/38],
	"deltoidal-icositetrahedron" :> kite[1, 2 - 1/s, ArcCos[-1/4 - s/8]],
	"deltoidal-hexecontahedron" :> kite[1, (7 + Sqrt[5])/6, ArcCos[(-5 - 2 Sqrt[5])/20]],
	"pentagonal-icositetrahedron" :> With[{t = tribonacci, o = ArcCos[(1 - tribonacci)/2]},
		turtle[{(t + 1)/2, 1, 1, 1, (t + 1)/2}, {ArcCos[2 - t], o, o, o, o}]],
	"pentagonal-hexecontahedron" :> With[{x = dualXi, o = ArcCos[-dualXi/2]},
		turtle[{(1 + x)/(2 - x^2), 1, 1, 1, (1 + x)/(2 - x^2)}, {ArcCos[-g^2 x/2 + g], o, o, o, o}]]|>];

(* The sizes of five of these triangles in nets drawn before one side was made 1. *)
presetBefore = With[{s = Sqrt[2], g = (1 + Sqrt[5])/2}, <|
	"triakis-octahedron" :> fromCosines[{1/4 - s/2, 1/2 + s/4, 1/2 + s/4}],
	"disdyakis-dodecahedron" :> fromCosines[{1/6 - s/12, 3/4 - s/8, 1/12 + s/2}],
	"disdyakis-triacontahedron" :> fromCosines[{(7 - 4 g)/30, (17 - 4 g)/20, (2 + 5 g)/12}],
	"triakis-icosahedron" :> fromCosines[{-3 g/10, (g + 7)/10, (g + 7)/10}],
	"pentakis-dodecahedron" :> fromCosines[{(-8 + 9 g)/18, (5 - g)/6, (5 - g)/6}]|>];

(* A triangle from any three values, refined from the sides the app found. *)
triangleFromGiven[given_List, sides_List] := Module[{a, b, c, area, measure, values, solution},
	values = exactValue[#[[2]]] & /@ given;
	If[MemberQ[values, $Failed], Return[$Failed]];
	If[Sort[given[[All, 1]]] === {"a", "b", "c"}, Return[fromSides @@ values[[Ordering[given[[All, 1]]]]]]];
	area = Sqrt[(a + b + c) (-a + b + c) (a - b + c) (a + b - c)]/4;
	measure = <|"a" -> a, "b" -> b, "c" -> c, "ha" -> 2 area/a, "hb" -> 2 area/b, "hc" -> 2 area/c,
		"A" -> ArcCos[(b^2 + c^2 - a^2)/(2 b c)]/Degree, "B" -> ArcCos[(a^2 + c^2 - b^2)/(2 a c)]/Degree, "C" -> ArcCos[(a^2 + b^2 - c^2)/(2 a b)]/Degree|>;
	solution = Quiet@Check[FindRoot[MapThread[measure[#1[[1]]] == #2 &, {given, values}], Transpose[{{a, b, c}, SetPrecision[N[sides], $digits]}], WorkingPrecision -> $digits], $Failed, {FindRoot::cvmit, FindRoot::jsing}];
	If[solution === $Failed, $Failed, fromSides @@ ({a, b, c} /. solution)]];

canonicalPolygon[shape_] := Module[{args = Lookup[shape, "args", {}], values},
	Switch[shape["kind"],
		"regular", regular[shape["n"]],
		"preset", Replace[Lookup[preset, shape["id"], $Failed], Missing[__] -> $Failed],
		"given-triangle", triangleFromGiven[shape["given"], shape["sides"]],
		"triangle" | "kite" | "trapezoid" | "parallelogram" | "house",
			values = exactValue /@ args;
			If[MemberQ[values, $Failed], $Failed, Switch[shape["kind"],
				"triangle", fromSides @@ values,
				"kite", kite[values[[1]], values[[2]], values[[3]] Degree],
				"trapezoid", trapezoid @@ values,
				"parallelogram", parallelogram[values[[1]], values[[2]], values[[3]] Degree],
				"house", house @@ values]],
		_, $Failed]];

(* The exact polygon with the drawn numbering: shifted, and mirrored if the face was reflected. *)
fitPolygon[polygon_, points_] := Module[{exact = Quiet@Check[hp[polygon], $Failed], p, q0, q, turn, error, best = {Infinity, $Failed}},
	If[exact === $Failed || Length[exact] =!= Length[points] || ! MatrixQ[exact, NumericQ], Return[$Failed]];
	If[signedArea[N[exact]] signedArea[N[points]] < 0, exact = Reverse[exact]];
	p = Complex @@@ N[points]; p -= Mean[p];
	Catch[Do[
		q0 = If[mirror, Reverse[{-#[[1]], #[[2]]} & /@ exact], exact];
		Do[
			q = Complex @@@ N[RotateLeft[q0, shift]]; q -= Mean[q];
			turn = Conjugate[q] . p;
			error = If[Abs[turn] == 0, Infinity, Max[Abs[p - q turn/Abs[turn]]]];
			If[error < best[[1]], best = {error, RotateLeft[q0, shift]}];
			If[error < 1.*^-9, Throw[Null]],
			{shift, 0, Length[points] - 1}],
		{mirror, {False, True}}]];
	If[best[[1]] < $matchTolerance, best[[2]], $Failed]];

(* Older versions of PolyLab resized polygons, usually so that one edge became 1. *)
fitScaled[polygon_, points_] := Module[{spread, exact = Quiet@Check[hp[polygon], $Failed], ratio, factor},
	If[exact === $Failed || Length[exact] =!= Length[points] || ! MatrixQ[exact, NumericQ], Return[$Failed]];
	spread[p_] := Norm[Flatten[(# - Mean[p]) & /@ p]];
	ratio = spread[N[points]]/spread[N[exact]];
	factor = SelectFirst[1/Norm[#] & /@ (RotateLeft[exact] - exact), Abs[# - ratio] < 1.*^-9 ratio &, recognize[ratio]];
	If[factor === $Failed, $Failed, fitPolygon[factor exact, points]]];

(* A polygon known only by its corners, for instance from an imported mesh. *)
polygonFromPoints[points_] := Module[{n = Length[points], edges, radii, edge, d, base, x, y},
	edges = Norm /@ (RotateLeft[points] - points);
	radii = Norm[# - Mean[points]] & /@ points;
	If[Max[edges] - Min[edges] < $matchTolerance && Max[radii] - Min[radii] < $matchTolerance,
		edge = Which[Abs[Mean[edges] - 1] < $matchTolerance, 1, True, recognize[Mean[edges], 1.*^-10]];
		If[edge =!= $Failed, Return[fitPolygon[edge regular[n], points]]]];
	d[i_, j_] := recognize[SquaredEuclideanDistance[points[[i]], points[[j]]]];
	base = d[1, 2];
	If[base === $Failed || base == 0, Return[$Failed]];
	fitPolygon[
		Catch[Join[{{0, 0}, {hp[Sqrt[base]], 0}}, Table[
			With[{a = d[1, k], b = d[2, k]},
				If[a === $Failed || b === $Failed, Throw[$Failed]];
				x = hp[(a - b + base)/(2 Sqrt[base])];
				y = Sign[Det[{points[[2]] - points[[1]], points[[k]] - points[[1]]}]] Sqrt[Max[0, hp[a] - x^2]];
				{x, y}], {k, 3, n}]]],
		points]];

(* ---------------- Layout: every net or body as points in space ---------------- *)

(* Faces in the order in which they are attached to a drawn one, with each corner measured from the shared edge. *)
layoutSteps[polygons_, hinges_, root_] := Module[{byFace, seen = <|root -> True|>, queue = {root}, steps = {}, face},
	byFace = Merge[Flatten[Table[With[{h = hinges[[k]]}, {h["a"] -> k, h["b"] -> k}], {k, Length[hinges]}]], Identity];
	While[queue =!= {},
		face = First[queue]; queue = Rest[queue];
		Do[With[{h = hinges[[k]]}, Module[{first = h["a"] === face, child, ea, eb, parent = polygons[face], own, start, u, same},
			child = If[first, h["b"], h["a"]];
			If[! KeyExistsQ[seen, child],
				seen[child] = True; AppendTo[queue, child];
				{ea, eb} = If[first, {h["ea"], h["eb"]}, {h["eb"], h["ea"]}];
				own = polygons[child]; start = own[[eb]];
				u = own[[Mod[eb, Length[own]] + 1]] - start; u = u/Sqrt[u . u];
				same = signedArea[parent] signedArea[own] > 0;
				AppendTo[steps, {face, child, ea, Mod[ea, Length[parent]] + 1, k, same, (own - Threaded[start]) . u, (own - Threaded[start]) . {-u[[2]], u[[1]]}}]]]],
			{k, Lookup[byFace, Key[face], {}]}]];
	steps];

signedArea[p_] := Total[p[[All, 1]] RotateLeft[p[[All, 2]]] - RotateLeft[p[[All, 1]]] p[[All, 2]]]/2;

(* All corners for the given fold angles, as {cos, sin} per hinge. The root face lies in the plane z = 0. *)
layoutPoints[polygons_, steps_, root_, turns_] := Module[{points = <|root -> (Append[#, 0] & /@ polygons[root])|>, normals = <|root -> {0, 0, 1}|>, p0, p1, u, v, w, n},
	Do[
		With[{parent = step[[1]], child = step[[2]], turn = turns[[step[[5]]]]},
			p0 = points[parent][[step[[3]]]]; p1 = points[parent][[step[[4]]]]; n = normals[parent];
			u = p1 - p0; u = u/Sqrt[u . u]; v = Cross[n, u];
			w = turn[[1]] v + turn[[2]] n;
			normals[child] = turn[[1]] n - turn[[2]] v;
			points[child] = If[step[[6]], (p1 - #) & /@ (KroneckerProduct[step[[7]], u] + KroneckerProduct[step[[8]], w]), (p0 + #) & /@ (KroneckerProduct[step[[7]], u] + KroneckerProduct[step[[8]], w])]],
		{step, steps}];
	points];

(* Angles that belong to the definition of a polygon, in radians *)
givenAngles[shape_] := Module[{args = Lookup[shape, "args", {}], values},
	values = Switch[shape["kind"],
		"kite" | "parallelogram", {exactValue[args[[3]]]},
		"given-triangle", exactValue[#[[2]]] & /@ Select[shape["given"], MatchQ[#[[1]], "A" | "B" | "C"] &],
		_, {}];
	DeleteCases[values, $Failed] Degree];

(* ---------------- Fold angles ---------------- *)

(* Angles that the corners of some body determine: {drawn number, all digits}, in radians without sign. *)
$determined = {};

(* {exact angle in radians, rank}: typed values first, then round ones, then recognized ones, then copies from another body. *)
knownAngle[hinge_] := Module[{degrees = hinge["angle"], exact, r, c},
	If[StringQ[Lookup[hinge, "exact", None]],
		exact = exactFromText[hinge["exact"]];
		If[exact =!= $Failed && Abs[N[exact] - degrees] < 1.*^-8, Return[{exact Degree, 1}]]];
	r = Rationalize[N[degrees], 1.*^-9];
	If[IntegerQ[r] || (Head[r] === Rational && Denominator[r] <= 16), Return[{r Degree, 2}]];
	c = recognize[Cos[degrees Degree], 1.*^-11, 2];
	If[c === $Failed, c = recognize[Cos[degrees Degree]^2, 1.*^-11, 2]; If[c =!= $Failed, c = Sign[Cos[degrees Degree]] Sqrt[c]]];
	If[c =!= $Failed, Return[{Sign[degrees] ArcCos[c], 3}]];
	With[{source = SelectFirst[$determined, Abs[First[#] - Abs[degrees Degree]] < $copiedAngle &]}, If[MissingQ[source], {$Failed, 5}, {Last[source], 4}]]];

meetingCorners[points_, tolerance_] := Module[{all = Join @@ KeyValueMap[Function[{face, list}, MapIndexed[{face, First[#2], N[#1]} &, list]], points], nearest, groups},
	nearest = Nearest[all[[All, 3]] -> "Index"];
	groups = DeleteDuplicates[First[Sort[nearest[#, {All, tolerance}]]] & /@ all[[All, 3]]];
	Join @@ Table[With[{members = Sort[nearest[all[[g, 3]], {All, tolerance}]]}, {all[[First[members], ;; 2]], all[[#, ;; 2]]} & /@ Rest[members]], {g, groups}]];

(* Fold angles to full precision. Hinges whose angle nothing determines keep their number and are reported. *)
solveAngles[polygons_, steps_, root_, hinges_, tolerance_] := Module[
	{angles, used, classOf, sign, classes, unknowns, start, turnsFor, pointsFor, known, pairs, trivial, residual, jacobian, free, fixed = <||>, x, r, j, h, rows, delta, worst, converged = False, loose},
	If[steps === {}, Return[<|"points" -> layoutPoints[polygons, steps, root, {}], "loose" -> {}, "determined" -> {}|>]];
	used = steps[[All, 5]];
	angles = hinges[[All, "angle"]] Degree // N;
	classes = Split[Sort[Abs[angles[[used]]]], #2 - #1 < $sameAngle &];
	unknowns = Length[classes];
	classOf = Table[If[MemberQ[used, k], First@Ordering[Abs[classes[[All, 1]] - Abs[angles[[k]]]], 1], 0], {k, Length[hinges]}];
	sign = If[# < 0, -1, 1] & /@ angles;
	start = SetPrecision[Mean /@ classes, $digits];
	turnsFor[t_] := With[{cs = Cos[t], sn = Sin[t]}, Table[If[classOf[[k]] == 0, {1, 0}, {cs[[classOf[[k]]]], sign[[k]] sn[[classOf[[k]]]]}], {k, Length[hinges]}]];
	pointsFor[t_] := layoutPoints[polygons, steps, root, turnsFor[t]];
	known = Table[First@MinimalBy[knownAngle[hinges[[#]]] & /@ DeleteDuplicatesBy[Pick[Range[Length[hinges]], classOf, c], {hinges[[#, "angle"]], Lookup[hinges[[#]], "exact", None]} &], Last], {c, unknowns}];
	known = MapThread[If[#1[[1]] === $Failed, #1, {Abs[#1[[1]]], #1[[2]]}] &, {known}];

	pairs = If[tolerance > 0, meetingCorners[pointsFor[start], tolerance], {}];
	(* Corners joined through the drawn hinges meet at any angle and say nothing. *)
	trivial = With[{moved = pointsFor[N[start] + Table[0.1 + 0.37 Mod[c GoldenRatio, 1], {c, unknowns}]]}, Norm[moved[#[[1, 1]]][[#[[1, 2]]]] - moved[#[[2, 1]]][[#[[2, 2]]]]] < 1.*^-9 & /@ pairs];
	pairs = Pick[pairs, trivial, False];
	If[pairs =!= {} && unknowns > $maxUnknowns, Return[$Failed]];
	residual[t_] := With[{p = pointsFor[t]}, Flatten[(p[#[[1, 1]]][[#[[1, 2]]]] - p[#[[2, 1]]][[#[[2, 2]]]]) & /@ pairs]];
	h = 10^(-Quotient[$digits, 2]);
	jacobian[t_, r0_] := Transpose[Table[(residual[t + h UnitVector[unknowns, c]] - r0)/h, {c, unknowns}]];

	x = start;
	free = IdentityMatrix[unknowns] // N;
	If[pairs =!= {},
		r = residual[x]; j = jacobian[x, r];
		free = Transpose[NullSpace[N[j], Tolerance -> 1.*^-6] /. {} -> {ConstantArray[0., unknowns]}]];
	(* What the meeting corners leave open is set by the most exact known angles. *)
	Do[
		If[Norm[free[[c]]] > 1.*^-5,
			fixed[c] = known[[c, 1]];
			free = With[{rest = NullSpace[{free[[c]]}]}, If[rest === {}, ConstantArray[0., {unknowns, 1}], free . Transpose[rest]]]],
		{c, SortBy[Range[unknowns], known[[#, 2]] &]}];
	loose = Keys[Select[fixed, # === $Failed &]];
	KeyValueMap[If[#2 =!= $Failed, x[[#1]] = hp[#2]] &, fixed];

	If[pairs === {}, converged = True,
		rows = Complement[Range[unknowns], Keys[fixed]];
		If[rows === {},
			converged = Max[Abs[residual[x]]] < 10^-$checkDigits,
			Do[
				r = residual[x]; worst = Max[Abs[r]];
				If[worst < 10^-$checkDigits, converged = True; Break[]];
				If[worst > 0.05, Break[]];
				j = jacobian[x, r][[All, rows]];
				delta = Quiet@Check[LinearSolve[Transpose[j] . j, -Transpose[j] . r], $Failed];
				If[delta === $Failed, Break[]];
				x[[rows]] += delta,
				{12}]]];
	If[! converged, Return[$Failed]];
	<|"points" -> pointsFor[x], "loose" -> Pick[Range[Length[hinges]], MemberQ[loose, #] & /@ classOf],
		"determined" -> Table[If[classOf[[k]] == 0 || MemberQ[loose, classOf[[k]]], Nothing, {Abs[angles[[k]]], Abs[x[[classOf[[k]]]]]}], {k, Length[hinges]}]|>];

(* ---------------- Number field ---------------- *)

(* The field is a list of basis numbers, kept both as digits and as formulas. It starts with 1 and grows only when a value
   needs it. Cube roots and the like stay symbols (letter[k]) until the end, because rewriting them in full is slow. *)
newField[{hints_, sines_}] := <|"n" -> {hp[1]}, "s" -> {1}, "hints" -> hints, "sines" -> sines, "letters" -> {}|>;

digitsOf[field_, formula_] := N[formula /. field["letters"], $digits];
writeOut[field_, formula_] := formula /. field["letters"];

(* The part of the lattice that only depends on the basis is reduced once. *)
$longNumbers = False;
relationDigits[size_] := If[$longNumbers, $checkDigits - 20, Min[8 size + 26, $checkDigits - 20]];
reducedBasis[basis_List, digits_] := reducedBasis[basis, digits] = LatticeReduce[Transpose@Join[{ConstantArray[0, Length[basis]]}, IdentityMatrix[Length[basis]], {Round[10^digits basis]}]];

relation[x_, basis_List] := Module[{size = Length[basis] + 1, digits, c},
	digits = relationDigits[size];
	c = First@LatticeReduce[Append[reducedBasis[basis, digits], Join[UnitVector[size, 1], {Round[10^digits x]}]]];
	If[heightDigits[Most[c]] < digits - 14 && Abs[Most[c] . Prepend[basis, x]] < 10^-$checkDigits Max[Abs[Most[c]]], Most[c], $Failed]];

(* x as a rational combination of the basis, or $Failed. *)
express[basis_List, x_] := Module[{c},
	If[Abs[x] < 10^-$checkDigits, Return[0 Range[Length[basis]]]];
	c = relation[x, basis];
	If[c === $Failed || First[c] == 0, $Failed, -Rest[c]/First[c]]];

formula[field_, c_] := c . field["s"];

squareFree[r_] := Times @@ (#1^Mod[#2, 2] & @@@ FactorInteger[Numerator[r] Denominator[r]]);

(* Sqrt of a field element, with rational squares taken out and nested roots undone where that is possible. *)
fieldSqrt[field_, c_] := Module[{content, primitive, a, b, root, k, free},
	If[Count[c, Except[0]] == 1 && c[[1]] != 0, Return[Sqrt[c[[1]]]]];
	content = GCD @@ c;
	primitive = c/content;
	free = squareFree[content];
	If[Length[c] == 2 && MatchQ[field["s"][[2]], Sqrt[_Integer]],
		{a, b} = primitive; root = field["s"][[2]]^2;
		k = Sqrt[a^2 - b^2 root];
		If[MatchQ[k, _Integer | _Rational] && a > 0,
			Return[Sqrt[content/free] Expand[Sqrt[free (a + k)/2] + Sign[b] Sqrt[free (a - k)/2]]]]];
	Sqrt[content/free] Sqrt[formula[field, free primitive]]];

(* Adds a generator, given as a formula. Its degree over the present field is found by trying. *)
withGenerator[field_, symbolic_, maxDegree_] := With[{key = {field["s"], field["letters"], symbolic, maxDegree, $longNumbers}},
	Lookup[$fields, Key[key], $fields[key] = findGenerator[field, symbolic, maxDegree]]];
$fields = <||>;

findGenerator[field_, symbolic_, maxDegree_] := Module[{g = digitsOf[field, symbolic], d = Length[field["n"]], isRoot = MatchQ[symbolic, Sqrt[_Integer]], s},
	Do[
		If[r d + 1 > $maxRelation, Return[field, Module]];
		If[express[Flatten[Table[field["n"] g^k, {k, 0, r - 1}]], g^r] =!= $Failed,
			If[r == 1, Return[field, Module]];
			s = If[isRoot, symbolic, letter[Length[field["letters"]] + 1]];
			Return[Join[field, <|
				"n" -> Flatten[Table[g^k field["n"], {k, 0, r - 1}]],
				"s" -> Flatten[Table[If[k == 0, 1, s^k] field["s"], {k, 0, r - 1}]],
				"letters" -> If[isRoot, field["letters"], Append[field["letters"], s -> writeOut[field, symbolic]]]|>], Module]],
		{r, 1, maxDegree}];
	field];

(* The real root of t^3 == a t + b when there is only one. *)
cardano[a_, b_] := Module[{inner = b^2/4 - a^3/27, cube},
	cube[x_] := If[N[x] < 0, -(-x)^(1/3), x^(1/3)];
	cube[b/2 + Sqrt[inner]] + cube[b/2 - Sqrt[inner]]];

(* The smallest field that contains the given field and the value g. *)
extend[field_, g_] := Module[{d = Length[field["n"]], larger, c, symbolic, p, q, s, a, b, poly = Null},
	(* Known numbers give the clearest formulas. *)
	Do[
		larger = Fold[withGenerator[#1, #2, 6] &, field, chain];
		If[Length[larger["n"]] > d && express[larger["n"], g] =!= $Failed, Return[larger, Module]],
		{chain, field["hints"]}];

	Do[
		If[r d + 1 > $maxRelation, Return[$Failed, Module]];
		c = express[Flatten[Table[field["n"] g^k, {k, 0, r - 1}]], g^r];
		If[c =!= $Failed,
			c = Partition[c, d];
			symbolic = $Failed;
			If[r == 2,
				p = express[field["n"], (c[[2]] . field["n"])^2 + 4 c[[1]] . field["n"]];
				If[p =!= $Failed, symbolic = If[d == 1, Sqrt[squareFree[p[[1]]]], fieldSqrt[field, p]]]];
			If[r == 3 && field["letters"] === {},
				{s, q, p} = formula[field, #] & /@ c;
				a = Expand[q + p^2/3]; b = Expand[2 p^3/27 + p q/3 + s];
				If[N[b^2/4 - a^3/27] > 0, symbolic = cardano[a, b]]];
			If[symbolic =!= $Failed,
				larger = withGenerator[field, symbolic, r];
				If[express[larger["n"], g] =!= $Failed, Return[larger, Module]]];
			(* Without a formula over the present field, g is described over the rationals. *)
			Do[c = express[Table[g^k, {k, 0, m - 1}], g^m]; If[c =!= $Failed, poly = Append[-c, 1]; Break[]], {m, 2, $maxRelation - 1}];
			If[poly === Null, Return[$Failed, Module]];
			larger = withGenerator[field, rootOf[poly, g], r];
			Return[If[express[larger["n"], g] =!= $Failed, larger, $Failed], Module]],
		{r, 2, 16}];
	$Failed];

rootOf[coefficients_, g_] := Module[{t, radicals, root},
	root = First[SortBy[t /. Solve[coefficients . t^Range[0, Length[coefficients] - 1] == 0, t, Reals, Cubics -> False, Quartics -> False], Abs[N[#, $digits] - g] &]];
	radicals = Quiet@ToRadicals[root];
	If[FreeQ[radicals, Complex | I | _Root] && LeafCount[radicals] < 80 && Abs[N[radicals, $digits] - g] < 10^-$checkDigits, radicals, root]];

complexity[x_] := LeafCount[x] + 0.2 Total[Log10[1. + Abs[Cases[{x}, _Integer, Infinity]]]];

tidy[x_] := First@SortBy[{x, Expand[x], Together[x], Factor[x]}, complexity];

(* Formulas for the values of one axis. All of them are field elements times one common square root. *)
axisFormulas[field0_, values_] := Module[{field = field0, distinct, reference, refFormula, formulas = <||>, find, elementFormula, options},
	distinct = DeleteDuplicates[SortBy[Select[Abs[values], # > 10^-$checkDigits &], N], Abs[#1 - #2] < 10^-$checkDigits &];
	find[x_] := Module[{found = express[field["n"], x], larger},
		If[found === $Failed,
			larger = extend[field, x];
			If[larger === $Failed, Throw[$Failed, "field"]];
			field = larger; found = express[field["n"], x]];
		found];
	elementFormula[x_] := With[{c = find[x]}, formula[field, c]];
	If[distinct === {}, Return[{field, <||>}]];
	If[AnyTrue[Take[distinct, UpTo[2]], express[field["n"], #] =!= $Failed &],
		reference = refFormula = 1,
		(* sines of the polygon angles, or the value with the simplest square *)
		find[First[distinct]^2];
		refFormula = SelectFirst[field["sines"], express[field["n"], First[distinct]/hp[#]] =!= $Failed &, None];
		reference = If[refFormula =!= None, hp[refFormula], First@MinimalBy[Take[distinct, UpTo[8]], complexity[elementFormula[#^2]] &]];
		If[refFormula === None, refFormula = With[{c = find[reference^2]}, tidy[fieldSqrt[field, c]]]]];
	Do[
		options = {tidy[tidy[elementFormula[x/reference]] refFormula]};
		If[refFormula =!= 1 && ! MatchQ[refFormula, _Sin], AppendTo[options, With[{c = find[x^2]}, tidy[fieldSqrt[field, c]]]]];
		options = Select[options, Abs[digitsOf[field, #] - x] < 10^-$checkDigits &];
		If[options === {}, Throw[$Failed, "field"]];
		formulas[Round[10^30 x]] = First@MinimalBy[writeOut[field, #] & /@ options, complexity],
		{x, distinct}];
	{field, formulas}];

lookupFormula[formulas_, x_] := If[Abs[x] < 10^-$checkDigits, 0, Module[{key = Round[10^30 Abs[x]], f},
	f = SelectFirst[Lookup[formulas, {key, key - 1, key + 1}], ! MissingQ[#] &];
	Which[MissingQ[f], $Failed, x > 0, f, LeafCount[f] < 60, tidy[-f], True, -f]]];

(* Exact formulas for points given with many digits in suitable axes. *)
exactPoints[points_, hints_] := Catch[Module[{field = newField[hints], formulas, columns = Transpose[points], result},
	result = Table[{field, formulas} = axisFormulas[field, column]; lookupFormula[formulas, #] & /@ column, {column, columns}];
	If[! FreeQ[result, $Failed], Throw[$Failed, "field"]];
	Transpose[result]], "field"];

(* Every coordinate by itself. This is for bodies with so many unrelated roots that no field of reasonable size holds them all.
   Coordinates without a formula stay numbers. Besides fields of roots there are bases with the cosines and sines of given
   angles and with all cosines of the regular polygons. *)
exactEach[points_, hints_, polygonSizes_, turns_] := Module[{fields = {newField[hints]}, bases = {}, cosines, cache = <||>, begin = AbsoluteTime[], one, find, fits},
	cosines = cosineBases[polygonSizes];
	fits[f_, x_] := f =!= $Failed && Abs[hp[f] - x] < 10^-$checkDigits;
	find[list_, x_] := Module[{c, f}, Do[
		c = express[field["n"], x];
		If[c =!= $Failed, f = tidy[writeOut[field, formula[field, c]]]; If[fits[f, x], Return[{field, f}, Module]]], {field, list}]; $Failed];
	one[x_] := Module[{f = find[Join[fields, bases], x], found, root = $Failed},
		If[f =!= $Failed, Return[f[[2]]]];
		If[AbsoluteTime[] - begin > $eachTime, Return[$Failed]];
		found = TimeConstrained[Catch[axisFormulas[newField[hints], {x}], "field"], $oneTime, $Failed];
		If[found =!= $Failed,
			root = lookupFormula[found[[2]], x];
			If[! fits[root, x], root = $Failed];
			If[root =!= $Failed && FreeQ[root, Root],
				If[Length[found[[1]]["n"]] > 1 && ! MemberQ[Lookup[fields, "s"], found[[1]]["s"]], AppendTo[fields, found[[1]]]];
				Return[root]]];
		f = TimeConstrained[find[Join[cosines, turnBases[turns, Select[fields, Length[#["n"]] <= 4 &]]], x], 2 $oneTime, $Failed];
		If[f =!= $Failed, AppendTo[bases, f[[1]]]; Return[f[[2]]]];
		root];
	Map[Function[x, If[Abs[x] < 10^-$checkDigits, 0, With[{key = Round[10^30 Abs[x]]},
		If[! KeyExistsQ[cache, key], cache[key] = one[Abs[x]]];
		Which[cache[key] === $Failed, x, x > 0, cache[key], True, tidy[-cache[key]]]]]], points, {2}]];

basisField[symbols_] := <|"n" -> hp[symbols], "s" -> symbols, "letters" -> {}|>;

cosineBases[polygonSizes_] := With[{sizes = DeleteCases[DeleteDuplicates[polygonSizes], 3 | 4 | 6], least = If[ContainsAny[polygonSizes, {3, 6}], 12, 4]},
	basisField[Cos[2 Pi Range[0, EulerPhi[#]/2 - 1]/#]] & /@
		Select[SortBy[DeleteDuplicates[LCM[least, ##] & @@@ Subsets[sizes, {1, 3}]], EulerPhi], EulerPhi[#]/2 <= $maxBasis &]];

turnBases[turns_, fields_] := Join @@ Table[
	basisField[Flatten[Outer[Times, writeOut[field, field["s"]], Sequence @@ ({1, Cos[#], Sin[#]} & /@ set)]]],
	{set, Subsets[Take[turns, UpTo[$maxTurns]], {1, 2}]}, {field, fields}];

(* {chains of numbers that may generate the field, tried in turn, sines for heights} for the polygons of the net *)
fieldHints[polygonSizes_] := Module[{n = DeleteDuplicates[If[Mod[#, 4] == 2, #/2, #] & /@ DeleteCases[polygonSizes, 3 | 4 | 6]], five, other, height = Sqrt[10 + 2 Sqrt[5]]},
	five = AnyTrue[n, Mod[#, 5] == 0 &];
	other = DeleteCases[n, 5 | 8 | 12];
	{DeleteDuplicates@Join[
		If[five, {{Sqrt[5]}}, {}],
		If[AnyTrue[n, Mod[#, 8] == 0 &], {{Sqrt[2]}}, {}],
		If[AnyTrue[n, Mod[#, 12] == 0 &], {{Sqrt[3]}}, {}],
		{Cos[2 Pi/#]} & /@ other,
		{{Sqrt[2]}, {Sqrt[3]}, {Sqrt[5]}},
		If[five, {{Sqrt[5], height}, {Sqrt[5], height, Sqrt[3]}, {Sqrt[5], height, Sqrt[2]}}, {}],
		{Cos[2 Pi/#], Sin[2 Pi/#]} & /@ other,
		{Cos[2 Pi/#], Sin[2 Pi/#], Sqrt[3]} & /@ other,
		{{Sqrt[2], Sqrt[3]}, {Sqrt[2], Sqrt[5]}, {Sqrt[3], Sqrt[5]}, {Sqrt[2], Sqrt[3], Sqrt[5]}, {tribonacci}, {Sqrt[5], snubXi}}],
	 Sin[2 Pi/#] & /@ other}];

(* ---------------- Axes ---------------- *)

unit[v_] := v/Sqrt[v . v];

(* Candidate axes with their origin. Which of them give the shortest coordinates is only seen once these are written. *)
bodyAxes[points_] := Module[{faces = Values[points], distinct, center, round, largest, edges, numeric, normal, e1, e2, middle, pairs, thirds, candidates = {}},
	distinct = distinctPoints[Join @@ faces];
	center = Mean[distinct];
	round = Max[#] - Min[#] < 10^-30 &[(# - center) . (# - center) & /@ distinct];
	edges[face_] := unit /@ (RotateLeft[face] - face);
	numeric = DeleteDuplicates[Take[Join @@ (edges /@ faces), UpTo[240]], Abs[N[#1] . N[#2]] > 1 - 1.*^-9 &];
	numeric = Take[numeric, UpTo[60]];
	(* perpendicular edges, preferably three of them *)
	pairs = Select[Subsets[Range[Length[numeric]], {2}], Abs[N[numeric[[#[[1]]]]] . N[numeric[[#[[2]]]]]] < 1.*^-12 &];
	thirds = Select[pairs, With[{third = Cross @@ N[numeric[[#]]]}, Max[Abs[N[numeric] . third]] > 1 - 1.*^-12] &, 1];
	candidates = Join[
		{center, Append[#, Cross @@ #]} & /@ (numeric[[#]] & /@ thirds),
		(* three equal axes of symmetry through faces, edges or corners *)
		{center, #} & /@ DeleteCases[perpendicularTriple /@ Take[Join[
			{(Mean[#] - center) & /@ MaximalBy[faces, Length]},
			byLength[(# - center) & /@ Flatten[(RotateLeft[#] + #)/2 & /@ faces, 1]],
			byLength[(# - center) & /@ distinct]], UpTo[$maxAxes]], None],
		If[round, {center, Append[#, Cross @@ #]} & /@ (numeric[[#]] & /@ Take[pairs, UpTo[1]]), {}]];
	(* the largest face as the base *)
	largest = First@MaximalBy[faces, Length];
	middle = If[round, center, Mean[largest]];
	normal = unit[Cross[largest[[2]] - largest[[1]], largest[[3]] - largest[[2]]]];
	If[(center - Mean[largest]) . normal < -10^-30, normal = -normal];
	e1 = First[edges[largest]]; e2 = Cross[normal, e1];
	Append[candidates, {middle, {e1, e2, normal}}]];

byLength[directions_] := Values[KeySort[GroupBy[directions, Round[N[# . #], 1.*^-9] &]]];

perpendicularTriple[directions_] := Module[{own = Select[directions, # . # > 10^-20 &], d, third},
	If[own === {}, Return[None]];
	d = Normalize /@ N[own];
	Do[
		third = Cross[d[[i]], d[[j]]];
		If[Abs[d[[i]] . d[[j]]] < 1.*^-12 && AnyTrue[d, Abs[# . third] > 1 - 1.*^-12 &],
			Return[With[{a = unit[own[[i]]], b = unit[own[[j]]]}, {a, b, Cross[a, b]}], Module]],
		{i, Min[Length[own], 40]}, {j, i + 1, Length[own]}];
	None];

distinctPoints[points_] := points[[Values[PositionIndex[Round[10^12 points]][[All, 1]]]]];

(* ---------------- Export ---------------- *)

connectedGroups[ids_, hinges_] := ConnectedComponents[Graph[ids, UndirectedEdge[#["a"], #["b"]] & /@ hinges]];

(* A body in 3D: points of every face, and which of them are known exactly. *)
solveBody[polygons_, exactFaces_, hinges_] := Module[{ids = Keys[polygons], root, steps, solution = $Failed, exactGroups, main, angles, loose},
	root = First@MaximalBy[ids, Length[polygons[#]] &];
	steps = layoutSteps[polygons, hinges, root];
	If[AllTrue[ids, exactFaces[#] &],
		Do[If[solution === $Failed, solution = solveAngles[polygons, steps, root, hinges, tolerance]], {tolerance, $meetTolerances}]];
	If[solution === $Failed, solution = solveAngles[polygons, steps, root, hinges, 0]];
	loose = solution["loose"];
	exactGroups = connectedGroups[Select[ids, exactFaces[#] &], Select[Delete[hinges, List /@ loose], exactFaces[#["a"]] && exactFaces[#["b"]] &]];
	main = If[exactGroups === {}, {}, First@MaximalBy[exactGroups, Length]];
	<|"points" -> solution["points"], "exact" -> main, "loose" -> loose, "determined" -> solution["determined"]|>];

(* All bodies. An angle that is loose in one of them may be a copy of one that another determines, also of one that is not exported. *)
solveBodies[bodies_, others_] := Module[{solve = solveBody @@ # &, solved, loose},
	solved = solve /@ bodies;
	loose = Abs[Join @@ MapThread[#1[[3, #2["loose"], "angle"]] &, {bodies, solved}]] Degree;
	If[loose === {}, Return[solved]];
	Block[{$determined = Join @@ Lookup[Join[solved, solve /@ Select[others, AnyTrue[Abs[#[[3, All, "angle"]]] Degree, Function[angle, Min[Abs[loose - angle]] < $copiedAngle]] &]], "determined"]},
		If[$determined === {}, solved, MapThread[If[#2["loose"] === {}, #2, solve[#1]] &, {bodies, solved}]]]];

toAxes[points_, {origin_, axes_}] := (# - origin) . Transpose[axes] & /@ points;

(* {points of every face, number of faces without formulas} in the axes that need the shortest formulas *)
describe[points_, exactIds_, candidates_, hints_, turns_] := Module[{exact = <||>, distinct, formulas = $Failed, axes = First[candidates], size = Infinity, index, found, begin = AbsoluteTime[]},
	If[exactIds =!= {},
		distinct = distinctPoints[Join @@ Lookup[points, exactIds]];
		Do[
			If[size < $shortEnough 3 Length[distinct] || (formulas =!= $Failed && AbsoluteTime[] - begin > $axesTime), Break[]];
			found = TimeConstrained[exactPoints[toAxes[distinct, candidate], hints], If[formulas === $Failed, $formulaTime, $axesTime], $Failed];
			(* Nets of irregular polygons turn by odd angles again and again, which gives fractions with many digits. *)
			If[found === $Failed && formulas === $Failed, found = Block[{$longNumbers = True}, TimeConstrained[exactPoints[toAxes[distinct, candidate], hints], $formulaTime, $Failed]]];
			If[found =!= $Failed && complexity[found] < size, size = complexity[found]; formulas = found; axes = candidate],
			{candidate, candidates}];
		If[formulas === $Failed,
			formulas = Block[{$longNumbers = True}, exactEach[toAxes[distinct, axes = Last[candidates]], hints, Length /@ Lookup[points, exactIds], turns]]];
		If[formulas =!= $Failed,
			index = Nearest[N[distinct] -> "Index"];
			Do[exact[id] = formulas[[First[index[N[#]]]]] & /@ points[id], {id, exactIds}]]];
	{Association@Table[id -> If[KeyExistsQ[exact, id], exact[id], toAxes[points[id], axes]], {id, Keys[points]}], Length[points] - Length[exact]}];

(* {polygons, exactFaces, hinges} of every body *)
splitBodies[polygons_, exactFaces_, hinges_] := {KeyTake[polygons, #], exactFaces, Function[group, Select[hinges, MemberQ[group, #["a"]] &]][#]} & /@ connectedGroups[Keys[polygons], hinges];

export3D[polygons_, exactFaces_, hinges_, others_, hints_, turns_] := Module[{result = <||>, missing = 0, shift = 0, previous = None, looseHinges = {}, groups = splitBodies[polygons, exactFaces, hinges], bodies, body, own, points, count, radius},
	progress["Solving " <> If[Length[groups] == 1, "the body", ToString[Length[groups]] <> " bodies"]];
	bodies = solveBodies[groups, others];
	Do[
		own = groups[[k, 3]]; body = bodies[[k]];
		looseHinges = Join[looseHinges, own[[body["loose"], "angle"]]];
		progress["Writing coordinates of body " <> ToString[k] <> " of " <> ToString[Length[groups]]];
		{points, count} = describe[body["points"], body["exact"], bodyAxes[If[body["exact"] === {}, body["points"], KeyTake[body["points"], body["exact"]]]], hints,
			DeleteDuplicates@Join[turns, Abs[First[#]] & /@ Select[knownAngle /@ Delete[own, List /@ body["loose"]], MatchQ[Last[#], 1 | 2] && First[#] =!= 0 &]]];
		missing += count;
		(* Bodies stand side by side. *)
		radius = Max[Abs[N[Join @@ Values[points]][[All, 1]]]];
		If[previous =!= None, shift += Ceiling[previous + radius] + 1; points = Map[# + {shift, 0, 0} &, points, {2}]];
		previous = radius;
		result = Join[result, points],
		{k, Length[groups]}];
	{result, missing, looseHinges}];

(* Nets in 2D keep their places on the canvas, rounded to 1/100. A net that lies askew is turned until its nearest edge is level. *)
export2D[polygons_, exactFaces_, hinges_, places_, hints_, turns_] := Module[{groups = connectedGroups[Keys[polygons], hinges], nets, turned = False, result = <||>, missing = 0, right = None, anchor0 = None},
	Do[Module[{ids = group, own, root, steps, points, drawn, turn, edges, best, e1, e2, anchor, canvas, formulas, count, exactIds, shift, extent},
		progress["Writing coordinates of net " <> ToString[Length[result] + 1]];
		own = Select[hinges, MemberQ[ids, #["a"]] &];
		root = First[ids];
		steps = layoutSteps[polygons, own, root];
		points = layoutPoints[polygons, steps, root, ConstantArray[{1, 0}, Length[own]]];
		points = Map[Most, points, {2}];
		canvas[p_, id_] := With[{t = places[id]}, {t[[1]], t[[2]]} + RotationMatrix[t[[3]]] . p];
		drawn = places[root];
		(* The y axis of the canvas points down, the one of a plot up. *)
		edges = SortBy[Join @@ KeyValueMap[Function[{id, list}, Table[{id, i, unit[N[list[[Mod[i, Length[list]] + 1]] - list[[i]]]]}, {i, Length[list]}]], points],
			Module[{a = Arg[Complex @@ (RotationMatrix[drawn[[4]]] . #[[3]])]}, Round[Min[Abs[{a, Pi - Abs[a]}]], 1.*^-9]] &];
		best = First[edges];
		e1 = With[{list = points[best[[1]]]}, unit[list[[Mod[best[[2]], Length[list]] + 1]] - list[[best[[2]]]]]];
		If[(RotationMatrix[drawn[[4]]] . N[e1])[[1]] < 0, e1 = -e1];
		turn = Arg[Complex @@ (RotationMatrix[drawn[[4]]] . N[e1])];
		If[Abs[turn] > 1.*^-6, turned = True];
		e2 = {e1[[2]], -e1[[1]]};
		anchor = points[best[[1]]][[best[[2]]]];
		exactIds = With[{groups2 = connectedGroups[Select[ids, exactFaces[#] &], Select[own, exactFaces[#["a"]] && exactFaces[#["b"]] &]]}, If[groups2 === {}, {}, First@MaximalBy[groups2, Length]]];
		{formulas, count} = describe[points, exactIds, {{anchor, {e1, e2}}}, hints, turns];
		missing += count;
		shift = places[best[[1]]][[5, best[[2]]]] {1, -1};
		AppendTo[result, group -> {formulas, shift}]],
		{group, groups}];
	nets = Values[result];
	result = Join @@ Table[Module[{formulas = net[[1]], shift, xs},
		xs = N[Join @@ Values[formulas]][[All, 1]];
		shift = Which[
			Length[nets] == 1, {0, 0},
			turned, If[right === None, {0, 0}, {Ceiling[right - Min[xs]] + 1, 0}],
			True, Round[100 (net[[2]] - nets[[1, 2]])]/100];
		right = Max[xs] + shift[[1]];
		Map[# + shift &, formulas, {2}]], {net, nets}];
	{result, missing, {}}];

(* Numbers that were not turned into formulas *)
approximate[p_List] := If[FreeQ[p, _Real], p, If[Abs[#] < 10^-$approximateDigits, 0, SetPrecision[#, $approximateDigits]] & /@ N[p, $digits]];

exportNet[input_, path_] := Module[{vertices, polygonsOut, report},
	(* Every operation keeps the same number of digits, otherwise the ones lost in long chains of faces are cut off. *)
	{vertices, polygonsOut, report} = Block[{$MinPrecision = $digits, $MaxPrecision = $digits}, exactNet[input]];
	vertices = approximate /@ vertices;
	Export[path, {vertices, polygonsOut}, "MX"];
	report];

exactNet[input_] := Module[{faces = input["faces"], hinges, polygons = <||>, exactFaces = <||>, cache = <||>, places, points, missing, loose, vertices, index, polygonsOut, hints, turns, corners, triangles, others = {}, planar = input["mode"] === "2d", approximateCount},
	progress["Reading polygons"];
	Do[Module[{face = faces[[k]], drawn, key, fitted},
		drawn = N[face["points"]];
		key = {face["shape"], Round[drawn, 1.*^-7]};
		fitted = Lookup[cache, Key[key], cache[key] = Module[{canonical = canonicalPolygon[face["shape"]], own = $Failed},
			If[canonical =!= $Failed, own = fitPolygon[canonical, drawn];
				If[own === $Failed && KeyExistsQ[presetBefore, Lookup[face["shape"], "id", None]], own = fitPolygon[presetBefore[face["shape", "id"]], drawn]];
				If[own === $Failed, own = fitScaled[canonical, drawn]]];
			If[own === $Failed, polygonFromPoints[drawn], own]]];
		exactFaces[k] = fitted =!= $Failed;
		polygons[k] = If[fitted === $Failed, SetPrecision[drawn, $digits], fitted]],
		{k, Length[faces]}];
	hinges = Append[#, {"a" -> #["a"] + 1, "b" -> #["b"] + 1, "ea" -> #["ea"] + 1, "eb" -> #["eb"] + 1}] & /@ input["hinges"];
	If[planar, hinges = Select[hinges, ! TrueQ[#["separate"]] &]];
	(* Only bodies with a chosen face matter. *)
	With[{ids = Join @@ Select[connectedGroups[Keys[polygons], hinges], IntersectingQ[#, input["chosen"] + 1] &]},
		If[! planar, others = splitBodies[KeyDrop[polygons, ids], exactFaces, Select[hinges, ! MemberQ[ids, #["a"]] &]]];
		polygons = KeyTake[polygons, Sort[ids]]; exactFaces = KeyTake[exactFaces, ids];
		hinges = Select[hinges, MemberQ[ids, #["a"]] &]];
	hints = fieldHints[Union[Length /@ Values[polygons]]];
	turns = DeleteDuplicates[Join @@ (givenAngles[#["shape"]] & /@ faces[[Keys[polygons]]])];

	{points, missing, loose} = If[planar,
		places = Association@Table[k -> Module[{t = N[faces[[k, "place"]]], drawn = N[faces[[k, "points"]]], turn},
			(* the angle between the exact polygon and the canvas, and the corners on the canvas *)
			turn = With[{p = Complex @@@ drawn, q = Complex @@@ N[polygons[k]]}, Arg[Conjugate[q - Mean[q]] . (p - Mean[p])]];
			{t[[1]], t[[2]], t[[3]], t[[3]] + turn, ({t[[1]], t[[2]]} + RotationMatrix[t[[3]]] . #) & /@ drawn}], {k, Keys[polygons]}];
		export2D[polygons, exactFaces, hinges, places, hints, turns],
		export3D[polygons, exactFaces, hinges, others, hints, turns]];

	progress["Saving"];
	vertices = Join @@ points /@ (input["chosen"] + 1);
	index = Range[Length[vertices]];
	If[TrueQ[input["deduplicate"]],
		index = With[{near = Nearest[N[vertices] -> "Index"]}, Min[near[N[#], {All, $sameCorner}]] & /@ vertices];
		vertices = vertices[[Union[index]]];
		index = index /. AssociationThread[Union[index], Range[Length[vertices]]]];
	polygonsOut = Join @@ Table[
		corners = Take[index, Length[points[k + 1]]]; index = Drop[index, Length[corners]];
		triangles = Lookup[faces[[k + 1]], "triangles", Null];
		If[ListQ[triangles], corners[[# + 1]] & /@ triangles, {corners}],
		{k, input["chosen"]}];
	approximateCount = Count[vertices, p_ /; ! FreeQ[p, _Real]];
	{vertices, polygonsOut, <|"vertices" -> Length[vertices], "polygons" -> Length[polygonsOut], "approximate" -> approximateCount, "looseAngles" -> N[DeleteDuplicates[loose, Abs[#1 - #2] < 1.*^-6 &]], "inexactFaces" -> Count[Values[exactFaces], False]|>}];

(* ---------------- Start from PolyLab: wolfram -script ExactNet.wl input.json output.mx ---------------- *)

With[{arguments = Drop[$CommandLine, First[Flatten[Position[$CommandLine, "-script"]], Length[$CommandLine]]]},
	If[Length[arguments] == 3 && StringEndsQ[First[arguments], "ExactNet.wl"],
		WriteString[$Output, "RESULT ", ExportString[Quiet@exportNet[Import[arguments[[2]], "RawJSON"], arguments[[3]]], "RawJSON", "Compact" -> True], "\n"]]];
