(* 3D slike za poročilo. Požene ga slike.py v mapi zagona, kjer je rezultati.json. *)

(* ---- Parametri ---- *)
line = 0.0022; (* LINETHICKNESS *)
dot = 0.022; (* DOT SIZE *)
red = RGBColor["#dc2626"];
blue = RGBColor["#1d4ed8"];
amber = RGBColor["#fbbf24"];
radius = 0.55; (* krogle okoli oglišča *)
resolution = 300;

data = Import["rezultati.json", "RawJSON"];

faces[body_, opacity_ : 1] := {
	EdgeForm[{Black, Thickness[line]}],
	FaceForm[{Opacity[opacity], amber}],
	Polygon /@ body["faces"]
};

hinges[body_] := Table[
	If[hinge["chosen"],
		{red, Thickness[3.2 line], Line[hinge["ends"]]},
		{GrayLevel[0.35], Thickness[line], Line[hinge["ends"]]}
	],
	{hinge, body["hinges"]}
];

show[parts_, view_, size_, options___] := Graphics3D[
	parts,
	options,
	Boxed -> False, Lighting -> "Neutral", ViewPoint -> view, ViewVertical -> {0, 0, 1},
	ImageSize -> size, SphericalRegion -> False, PlotRangePadding -> Scaled[0.02]
];

export[name_, picture_] := Export[name <> ".png", picture, ImageResolution -> resolution, Background -> White];

(* ---- Raztrgana mreža: zapognjen je en sam pregib ---- *)
torn = data["raztrganje"];
gap = torn["gap"];
export["raztrganje", show[
	{
		faces[torn], hinges[torn],
		{blue, Thickness[3.2 line], Line /@ gap},
		{EdgeForm[None], Opacity[0.35], blue, Polygon[{gap[[1, 1]], gap[[1, 2]], If[Norm[gap[[1, 1]] - gap[[2, 1]]] < 10^-6, gap[[2, 2]], gap[[2, 1]]]}]}
	},
	{-1.2, -2.2, 1.5}, 230
]];

(* ---- Šest trikotnikov z istimi tremi koti in njihova sled na krogli ---- *)
arc[p_, q_, r_] := Module[{angle = VectorAngle[p, q]},
	Line[Table[r (Sin[(1 - s) angle] p + Sin[s angle] q)/Sin[angle], {s, 0., 1., 1/40.}]]
];

sphere[body_] := Module[{center, ends, axes, chosen, free},
	center = First[Select[Tally[Round[Flatten[body["faces"], 1], 10.^-6]], Last[#] == 6 &]][[1]];
	ends = Table[
		If[Norm[hinge["ends"][[1]] - center] < 10^-3, hinge["ends"][[2]], hinge["ends"][[1]]] - center,
		{hinge, body["hinges"]}
	];
	axes = Normalize /@ ends;
	chosen = Pick[axes, #["chosen"] & /@ body["hinges"]];
	free = Pick[axes, Not[#["chosen"]] & /@ body["hinges"]];
	{
		{
			EdgeForm[{Black, Thickness[line]}], FaceForm[{Opacity[0.55], amber}],
			Polygon /@ Map[# - center &, body["faces"], {2}]
		},
		{red, Thickness[2.4 line], Line[{{0, 0, 0}, #}] & /@ chosen},
		{Opacity[0.18], GrayLevel[0.6], Specularity[0], Sphere[{0, 0, 0}, radius]},
		{
			Thickness[2 line], Black,
			Table[
				With[{corners = Select[Map[# - center &, face], Norm[#] > 10^-3 &]}, arc[Normalize[corners[[1]]], Normalize[corners[[2]]], 1.004 radius]],
				{face, body["faces"]}
			]
		},
		{blue, Thickness[2 line], Dashing[{0.012, 0.01}], arc[#[[1]], #[[2]], 1.008 radius] & /@ Subsets[free, {2}]},
		{red, Specularity[0], Sphere[radius #, dot] & /@ chosen},
		{blue, Specularity[0], Sphere[radius #, 1.4 dot] & /@ free}
	}
];

panels = Table[
	show[sphere[data["dve_obliki"][[k]]], {{1.4, -2.6, 1.7}, {-2.2, -1.2, 1.9}}[[k]], 300, PlotRange -> 1.02 {{-1, 1}, {-1, 1}, {-1, 1}}, SphericalRegion -> True],
	{k, 2}
];
export["dve_obliki", GraphicsRow[ImageCrop[Rasterize[#, ImageResolution -> resolution]] & /@ panels, ImageSize -> 520]];

(* ---- Velike mreže ---- *)
large = {
	show[{faces[data["trikotna"]], hinges[data["trikotna"]]}, {0.6, -2.2, 1.9}, 260],
	show[{faces[data["kvadratna"]], hinges[data["kvadratna"]]}, {1.3, -2.4, 1.6}, 260],
	show[{faces[data["miura"]], hinges[data["miura"]]}, {0.9, -2.2, 2.4}, 260]
};
export["velike", GraphicsRow[ImageCrop[Rasterize[#, ImageResolution -> resolution]] & /@ large, ImageSize -> 540]];

(* ---- Obroč z luknjo: zasuki se izničijo, premiki ne ---- *)
hole = data["luknja"];
export["luknja", show[
	{
		faces[hole], hinges[hole],
		{blue, Thickness[3.2 line], Line /@ hole["gap"]},
		{blue, Arrowheads[0.03], Thickness[1.6 line], Arrow[{Mean[hole["gap"][[1]]], Mean[hole["gap"][[2]]]}]}
	},
	{0.5, -2.6, 1.5}, 260
]];

(* ---- Magneta na sklenjenih krogih ---- *)
(* pogled z zunanje strani na stik, ki je moder *)
towards[body_] := With[{middle = Mean[Flatten[body["faces"], 1]]}, Normalize[Mean[body["stik"]] - middle]];
corner = data["magneta"]["oglisci"];
edge = data["magneta"]["robova"];
magnets = {
	show[{faces[corner], hinges[corner], {blue, Specularity[0], Sphere[First[corner["stik"]], 2 dot]}}, 3 towards[corner] + {-1.6, -1.2, 0.9}, 260],
	show[{faces[edge], hinges[edge], {blue, Thickness[3.2 line], Line[edge["stik"]]}}, 3 towards[edge] + {0.4, 0.3, 0.8}, 260]
};
export["magneta", GraphicsRow[ImageCrop[Rasterize[#, ImageResolution -> resolution]] & /@ magnets, ImageSize -> 420]];
